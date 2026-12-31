package bots_test

import (
	"reflect"
	"testing"

	"failcity/server/internal/bots"
	"failcity/server/internal/rules"
)

func TestMailMovesToAnotherTable(t *testing.T) {
	t.Parallel()
	first := bots.NewTable(1, rules.Guide{}, bots.Level{}, bots.Level{})
	call := bots.Call{From: rules.Watcher, Kind: bots.LookAt, District: "water"}
	first.Say(rules.Watcher, call, 20)
	mail := first.Mail()
	if len(mail) != 2 {
		t.Fatalf("%d letters are on their way, want one for each teammate", len(mail))
	}
	second := bots.NewTable(2, rules.Guide{}, bots.Level{}, bots.Level{})
	second.SetMail(mail)
	for role := rules.Watcher; role <= rules.Timer; role++ {
		if early := second.Heard(role, 19); early != nil {
			t.Errorf("%s heard %v too early", role, early)
		}
		if got, want := second.Heard(role, 20), first.Heard(role, 20); !reflect.DeepEqual(got, want) {
			t.Errorf("%s heard %v, want %v", role, got, want)
		}
	}
}
