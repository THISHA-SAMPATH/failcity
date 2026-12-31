package room

import (
	"log/slog"
	"time"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/rules"
)

// The Storm is a real failure in a match: the server that runs it kills itself
// and another one has to go on.
const (
	// It strikes this long before the end.
	stormEarliest = 80
	stormLatest   = 40
	// If no other server is ready then, it may come later, but the teams still
	// need time to play on.
	stormTooLate = 20
	// Another server is ready if its last sign is younger than this.
	readyFor = 2 * beatEvery
	// Time for the players to hear why the picture is about to stop.
	lastWords = 200 * time.Millisecond
)

// AllowStorm lets hosts choose the Storm. die has to kill the whole server at
// once, without any goodbye. It comes before Share, which starts rooms.
func (h *Hub) AllowStorm(die func()) { h.die = die }

func (h *Hub) canStorm() bool { return h.die != nil && h.keeper != nil && h.log.Lasts() }

// backup reports whether another server is alive and could take over now.
func (k *keeper) backup() bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	now := time.Now()
	if now.Sub(k.beatAt) > trustFor {
		return false // we know nothing about the others
	}
	for name, s := range k.seen {
		if name != k.name && s.alive && now.Sub(s.since) < readyFor {
			return true
		}
	}
	return false
}

// stormAt is how many seconds before the end the Storm comes. It is another
// moment in each match, and it stays the same when the match changes servers.
func stormAt(seed uint64) int {
	const span = stormEarliest - stormLatest + 1
	return stormLatest + int(newSeedFrom(seed)*0x9e3779b97f4a7c15>>32%span) //nolint:gosec // Below span.
}

// strike kills this server if it is time for the Storm.
func (r *room) strike(now time.Time) {
	second := r.hub.guide.TicksPerSecond
	if r.phase != pb.Phase_PHASE_PLAYING || r.closed || !r.storm || r.report != nil || r.tick%second != 0 || !r.hub.canStorm() {
		return
	}
	left := r.match.View(rules.Watcher).TicksLeft / second
	if left > stormAt(r.seed) || left < stormTooLate || !r.hub.keeper.backup() {
		return
	}
	if mine, err := r.hub.keeper.signs.Claim(r.hub.name()); err != nil || !mine {
		return // out of reach, or another server is about to die
	}
	r.struckAt, r.report = now, &pb.StormReport{}
	if !r.keep() {
		return // without this mark the next server would strike again
	}
	r.tellRoom()
	time.Sleep(lastWords)
	slog.Warn("the Storm kills this server", "ticks", r.tick)
	r.hub.die()
	r.letGo() // only if it could not die
}

// calm tells the players how long the Storm took, once the clock may run
// again. It returns false if that could not be saved.
func (r *room) calm(now time.Time) bool {
	if r.report == nil || r.report.GetOver() {
		return true
	}
	took := now.Sub(r.struckAt)
	if took < 0 {
		took = 0 // the clocks of the two servers do not agree
	}
	r.report = &pb.StormReport{Over: true, Milliseconds: num(int(took.Milliseconds()))}
	slog.Info("the match goes on after the Storm", "took", took)
	if !r.keep() {
		return false
	}
	r.tellRoom()
	return true
}
