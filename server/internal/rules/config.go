package rules

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v3"
)

// thousand is the scale for people and rates. Whole thousandths keep 3.5
// people a second exact, where floats could differ between machines.
const thousand = 1000

// maxNumber keeps every sum in the engine far away from overflow.
const maxNumber = 1_000_000

var idPattern = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)

// Config holds checked rules. Only Load can make a usable one.
type Config struct {
	// Beginner slows energy for both teams.
	Beginner bool

	ticksPerSecond int
	matchTicks     int
	startPeople    int
	winBelow       int
	recovery       int
	energyStart    int
	energyMax      int
	energyTicks    int
	beginnerTicks  int
	lockTicks      int
	chainWindow    int
	chainExtra     int
	handSize       int
	refillTicks    int
	logTicks       int
	fakeUses       int
	fakeTicks      int

	districts         []district
	attacks           []attackCard
	tools             []toolCard
	neighbourReadings []string
	neighbourLogs     []string
}

type district struct {
	id       string
	needs    []int
	buffer   int
	lossDown int
	lossSlow int
}

type attackCard struct {
	id             string
	cost           int
	onLink         bool
	cutsLink       bool
	hidesReadings  bool
	alwaysHeld     bool
	state          State
	stateWithOther State
	duration       int
	downTicks      int
	cycleTicks     int
	dealtTo        []Role
	fixedBy        []int
	symptom        string
	readings       []string
	downReadings   []string
	logs           []string
}

// harmless faults hide things but break nothing.
func (a attackCard) harmless() bool { return a.state == Working && !a.cutsLink }

type toolCard struct {
	id        string
	cost      int
	opensLogs bool
}

func (c *Config) districtIndex(id string) int {
	return slices.IndexFunc(c.districts, func(d district) bool { return d.id == id })
}

func (c *Config) attackIndex(id string) int {
	return slices.IndexFunc(c.attacks, func(a attackCard) bool { return a.id == id })
}

func (c *Config) toolIndex(id string) int {
	return slices.IndexFunc(c.tools, func(t toolCard) bool { return t.id == id })
}

func (c *Config) needIndex(d, need int) int { return slices.Index(c.districts[d].needs, need) }

func (c *Config) linked(a, b int) bool { return c.needIndex(a, b) >= 0 || c.needIndex(b, a) >= 0 }

// rate is a number in thousandths, read from the text so no float is involved.
type rate int

func (r *rate) UnmarshalYAML(n *yaml.Node) error {
	whole, part, _ := strings.Cut(n.Value, ".")
	if len(part) > 3 {
		return fmt.Errorf("line %d: %q has more than three decimals", n.Line, n.Value)
	}
	v, err := strconv.ParseUint(whole+part+strings.Repeat("0", 3-len(part)), 10, 31)
	if err != nil {
		return fmt.Errorf("line %d: %q is not a positive number", n.Line, n.Value)
	}
	*r = rate(v)
	return nil
}

type cardFile struct {
	Match struct {
		Seconds           int  `yaml:"seconds"`
		TicksPerSecond    int  `yaml:"ticks_per_second"`
		StartPopulation   int  `yaml:"start_population"`
		BreakersWinBelow  int  `yaml:"breakers_win_below"`
		RecoveryPerSecond rate `yaml:"recovery_per_second"`
	} `yaml:"match"`
	Energy struct {
		Start            int `yaml:"start"`
		Max              int `yaml:"max"`
		Seconds          int `yaml:"seconds_per_point"`
		BeginnerSeconds  int `yaml:"beginner_seconds_per_point"`
		WrongLockSeconds int `yaml:"wrong_tool_lock_seconds"`
	} `yaml:"energy"`
	Chain struct {
		WindowSeconds int `yaml:"window_seconds"`
		ExtraSeconds  int `yaml:"extra_seconds"`
	} `yaml:"chain"`
	Hand struct {
		Size          int `yaml:"size"`
		RefillSeconds int `yaml:"refill_seconds"`
	} `yaml:"hand"`
	Logs struct {
		OpenSeconds int `yaml:"open_seconds"`
	} `yaml:"logs"`
	Fake struct {
		Uses    int `yaml:"uses"`
		Seconds int `yaml:"seconds"`
	} `yaml:"fake"`
	Districts     []districtEntry `yaml:"districts"`
	NeighbourDown struct {
		Readings []string `yaml:"readings"`
		Logs     []string `yaml:"logs"`
	} `yaml:"neighbour_down"`
	Attacks []attackEntry `yaml:"attacks"`
	Tools   []toolEntry   `yaml:"tools"`
}

type districtEntry struct {
	ID    string   `yaml:"id"`
	Needs []string `yaml:"needs"`
	// A pointer, because zero is a real buffer and must differ from "missing".
	BufferSeconds *int `yaml:"buffer_seconds"`
	LossDown      rate `yaml:"loss_per_second_down"`
	LossSlow      rate `yaml:"loss_per_second_slow"`
}

type attackEntry struct {
	ID              string   `yaml:"id"`
	Cost            int      `yaml:"cost"`
	Target          string   `yaml:"target"`
	State           string   `yaml:"state"`
	StateWithOther  string   `yaml:"state_with_other_fault"`
	DurationSeconds int      `yaml:"duration_seconds"`
	DownSeconds     int      `yaml:"down_seconds"`
	CycleSeconds    int      `yaml:"cycle_seconds"`
	CutsLink        bool     `yaml:"cuts_link"`
	HidesReadings   bool     `yaml:"hides_readings"`
	DealtTo         []string `yaml:"dealt_to"`
	AlwaysHeld      bool     `yaml:"always_held"`
	FixedBy         []string `yaml:"fixed_by"`
	Symptom         string   `yaml:"symptom"`
	Readings        []string `yaml:"readings"`
	DownReadings    []string `yaml:"down_readings"`
	Logs            []string `yaml:"logs"`
}

type toolEntry struct {
	ID        string `yaml:"id"`
	Cost      int    `yaml:"cost"`
	OpensLogs bool   `yaml:"opens_logs"`
}

// checker collects every problem, so a bad file needs one round of fixing.
type checker struct{ errs []error }

func (c *checker) failf(format string, args ...any) {
	c.errs = append(c.errs, fmt.Errorf(format, args...))
}

func (c *checker) between(name string, v, low, high int) {
	if v < low || v > high {
		c.failf("%s must be from %d to %d, not %d", name, low, high, v)
	}
}

func (c *checker) ids(kind string, ids []string) {
	if len(ids) == 0 {
		c.failf("%s: the list is empty", kind)
	}
	for i, id := range ids {
		c.code(kind, id)
		if slices.Contains(ids[:i], id) {
			c.failf("%s: %q is listed twice", kind, id)
		}
	}
}

func (c *checker) code(where, code string) {
	if !idPattern.MatchString(code) {
		c.failf("%s: %q must be lower-case words joined by hyphens", where, code)
	}
}

// Load reads and checks the card file.
func Load(data []byte) (Config, error) {
	var f cardFile
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	if err := dec.Decode(&f); err != nil {
		return Config{}, fmt.Errorf("read cards: %w", err)
	}
	if err := dec.Decode(new(yaml.Node)); !errors.Is(err, io.EOF) {
		return Config{}, errors.New("read cards: the file must hold one document")
	}

	var c checker
	c.numbers(&f)
	if len(c.errs) > 0 {
		// The checks below divide by and compare with these numbers.
		return Config{}, fmt.Errorf("check cards: %w", errors.Join(c.errs...))
	}
	cfg := c.build(&f)
	if len(c.errs) > 0 {
		return Config{}, fmt.Errorf("check cards: %w", errors.Join(c.errs...))
	}
	return cfg, nil
}

func (c *checker) numbers(f *cardFile) {
	c.between("match.seconds", f.Match.Seconds, 1, maxNumber)
	c.between("match.ticks_per_second", f.Match.TicksPerSecond, 1, 1000)
	c.between("match.start_population", f.Match.StartPopulation, 1, maxNumber)
	c.between("match.breakers_win_below", f.Match.BreakersWinBelow, 1, f.Match.StartPopulation)
	c.between("match.recovery_per_second", int(f.Match.RecoveryPerSecond), 1, maxNumber)
	c.between("energy.max", f.Energy.Max, 1, 1000)
	c.between("energy.start", f.Energy.Start, 0, f.Energy.Max)
	c.between("energy.seconds_per_point", f.Energy.Seconds, 1, maxNumber)
	c.between("energy.beginner_seconds_per_point", f.Energy.BeginnerSeconds, 1, maxNumber)
	c.between("energy.wrong_tool_lock_seconds", f.Energy.WrongLockSeconds, 1, maxNumber)
	c.between("chain.window_seconds", f.Chain.WindowSeconds, 1, maxNumber)
	c.between("chain.extra_seconds", f.Chain.ExtraSeconds, 1, maxNumber)
	c.between("hand.size", f.Hand.Size, 1, 100)
	c.between("hand.refill_seconds", f.Hand.RefillSeconds, 1, maxNumber)
	c.between("logs.open_seconds", f.Logs.OpenSeconds, 1, maxNumber)
	c.between("fake.uses", f.Fake.Uses, 1, 1000)
	c.between("fake.seconds", f.Fake.Seconds, 1, maxNumber)
}

func (c *checker) build(f *cardFile) Config {
	tps := f.Match.TicksPerSecond
	cfg := Config{
		ticksPerSecond:    tps,
		matchTicks:        f.Match.Seconds * tps,
		startPeople:       f.Match.StartPopulation * thousand,
		winBelow:          f.Match.BreakersWinBelow * thousand,
		recovery:          c.perTick("match.recovery_per_second", f.Match.RecoveryPerSecond, tps),
		energyStart:       f.Energy.Start,
		energyMax:         f.Energy.Max,
		energyTicks:       f.Energy.Seconds * tps,
		beginnerTicks:     f.Energy.BeginnerSeconds * tps,
		lockTicks:         f.Energy.WrongLockSeconds * tps,
		chainWindow:       f.Chain.WindowSeconds * tps,
		chainExtra:        f.Chain.ExtraSeconds * tps,
		handSize:          f.Hand.Size,
		refillTicks:       f.Hand.RefillSeconds * tps,
		logTicks:          f.Logs.OpenSeconds * tps,
		fakeUses:          f.Fake.Uses,
		fakeTicks:         f.Fake.Seconds * tps,
		neighbourReadings: f.NeighbourDown.Readings,
		neighbourLogs:     f.NeighbourDown.Logs,
	}
	c.districts(f, &cfg)
	c.tools(f, &cfg)
	c.attacks(f, &cfg)
	c.clues(f)
	if len(c.errs) == 0 {
		c.hands(&cfg)
	}
	return cfg
}

func (c *checker) perTick(name string, r rate, tps int) int {
	if int(r)%tps != 0 {
		c.failf("%s does not divide evenly into %d ticks a second", name, tps)
	}
	return int(r) / tps
}

func (c *checker) districts(f *cardFile, cfg *Config) {
	ids := make([]string, len(f.Districts))
	for i, d := range f.Districts {
		ids[i] = d.ID
	}
	c.ids("districts", ids)
	for _, d := range f.Districts {
		out := district{id: d.ID}
		if d.BufferSeconds == nil {
			c.failf("%s: buffer_seconds is missing", d.ID)
		} else {
			c.between(d.ID+": buffer_seconds", *d.BufferSeconds, 0, maxNumber)
			out.buffer = *d.BufferSeconds * f.Match.TicksPerSecond
		}
		c.between(d.ID+": loss_per_second_down", int(d.LossDown), 1, maxNumber)
		c.between(d.ID+": loss_per_second_slow", int(d.LossSlow), 1, int(d.LossDown))
		out.lossDown = c.perTick(d.ID+": loss_per_second_down", d.LossDown, f.Match.TicksPerSecond)
		out.lossSlow = c.perTick(d.ID+": loss_per_second_slow", d.LossSlow, f.Match.TicksPerSecond)
		for i, need := range d.Needs {
			n := slices.Index(ids, need)
			if n < 0 {
				c.failf("%s: needs unknown district %q", d.ID, need)
				continue
			}
			if slices.Contains(d.Needs[:i], need) {
				c.failf("%s: %q is listed twice in needs", d.ID, need)
			}
			out.needs = append(out.needs, n)
		}
		cfg.districts = append(cfg.districts, out)
	}

	// Settle districts whose needs are settled. Any left over form a loop.
	settled := make([]bool, len(cfg.districts))
	for range cfg.districts {
		for i, d := range cfg.districts {
			if !slices.ContainsFunc(d.needs, func(n int) bool { return !settled[n] }) {
				settled[i] = true
			}
		}
	}
	var loop []string
	for i, ok := range settled {
		if !ok {
			loop = append(loop, ids[i])
		}
	}
	if loop != nil {
		c.failf("districts: %s depend on each other in a loop", strings.Join(loop, ", "))
	}
}

func (c *checker) tools(f *cardFile, cfg *Config) {
	ids := make([]string, len(f.Tools))
	for i, t := range f.Tools {
		ids[i] = t.ID
		c.between(t.ID+": cost", t.Cost, 1, cfg.energyMax)
		cfg.tools = append(cfg.tools, toolCard{id: t.ID, cost: t.Cost, opensLogs: t.OpensLogs})
	}
	c.ids("tools", ids)
}

func (c *checker) attacks(f *cardFile, cfg *Config) {
	ids := make([]string, len(f.Attacks))
	for i, a := range f.Attacks {
		ids[i] = a.ID
	}
	c.ids("attacks", ids)
	for _, a := range f.Attacks {
		c.between(a.ID+": cost", a.Cost, 1, cfg.energyMax)
		c.between(a.ID+": duration_seconds", a.DurationSeconds, 0, maxNumber)
		c.between(a.ID+": cycle_seconds", a.CycleSeconds, 0, maxNumber)
		c.between(a.ID+": down_seconds", a.DownSeconds, min(1, a.CycleSeconds), a.CycleSeconds)
		out := attackCard{
			id: a.ID, cost: a.Cost, onLink: a.Target == "link", cutsLink: a.CutsLink,
			hidesReadings: a.HidesReadings, alwaysHeld: a.AlwaysHeld,
			state:    c.state(a.ID, a.State),
			duration: a.DurationSeconds * f.Match.TicksPerSecond,
			// downTicks is only read when there is a cycle.
			downTicks: a.DownSeconds * f.Match.TicksPerSecond, cycleTicks: a.CycleSeconds * f.Match.TicksPerSecond,
			symptom: a.Symptom, readings: a.Readings, downReadings: a.DownReadings, logs: a.Logs,
		}
		out.stateWithOther = out.state
		if a.StateWithOther != "" {
			out.stateWithOther = c.state(a.ID, a.StateWithOther)
		}
		if a.Target != "link" && a.Target != "district" {
			c.failf("%s: target must be district or link, not %q", a.ID, a.Target)
		}
		if a.CutsLink && (a.Target != "link" || out.state != Working) {
			c.failf("%s: cuts_link needs target link and state working", a.ID)
		}
		if a.CycleSeconds > 0 && out.state != Down {
			c.failf("%s: cycle_seconds needs state down", a.ID)
		}
		for _, name := range a.DealtTo {
			i := slices.IndexFunc(breakerRoles, func(r Role) bool { return r.String() == name })
			if i < 0 {
				c.failf("%s: dealt_to has %q, which is not a Breaker role", a.ID, name)
				continue
			}
			out.dealtTo = append(out.dealtTo, breakerRoles[i])
		}
		if len(a.DealtTo) == 0 {
			out.dealtTo = breakerRoles
		}
		if len(a.FixedBy) == 0 {
			c.failf("%s: no tool fixes it", a.ID)
		}
		for _, name := range a.FixedBy {
			i := cfg.toolIndex(name)
			if i < 0 {
				c.failf("%s: fixed_by has unknown tool %q", a.ID, name)
			}
			out.fixedBy = append(out.fixedBy, i)
		}
		cfg.attacks = append(cfg.attacks, out)
	}
}

func (c *checker) state(where, name string) State {
	for _, s := range []State{Working, Slow, Down} {
		if s.String() == name {
			return s
		}
	}
	c.failf("%s: state must be working, slow or down, not %q", where, name)
	return Working
}

// clues makes sure no code a Keeper sees gives the attack away.
func (c *checker) clues(f *cardFile) {
	check := func(where string, codes ...string) {
		for _, code := range codes {
			c.code(where, code)
			for _, a := range f.Attacks {
				if strings.Contains(code, a.ID) {
					c.failf("%s: clue %q gives away %q", where, code, a.ID)
				}
			}
		}
	}
	check("neighbour_down", f.NeighbourDown.Readings...)
	check("neighbour_down", f.NeighbourDown.Logs...)
	for _, a := range f.Attacks {
		check(a.ID, a.Symptom)
		check(a.ID, a.Readings...)
		check(a.ID, a.DownReadings...)
		check(a.ID, a.Logs...)
	}
}

// hands makes sure a draw can never run out of different cards.
func (c *checker) hands(cfg *Config) {
	for _, r := range breakerRoles {
		held, pool := cfg.heldBy(r), cfg.poolFor(r)
		if len(held) > cfg.handSize || len(held)+len(pool) < cfg.handSize {
			c.failf("hand.size: %s cannot fill %d places from %d cards", r, cfg.handSize, len(held)+len(pool))
		}
	}
}

// heldBy lists the cards a role always holds.
func (c *Config) heldBy(r Role) []int {
	return c.cards(r, true)
}

// poolFor lists the cards a role can be dealt at random.
func (c *Config) poolFor(r Role) []int {
	return c.cards(r, false)
}

func (c *Config) cards(r Role, always bool) []int {
	var out []int
	for i, a := range c.attacks {
		if a.alwaysHeld == always && slices.Contains(a.dealtTo, r) {
			out = append(out, i)
		}
	}
	return out
}
