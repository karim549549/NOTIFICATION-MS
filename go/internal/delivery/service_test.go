package delivery

import (
	"reflect"
	"testing"
	"time"
)

func target(address string, cc, bcc int) Target {
	t := Target{Recipient: Recipient{Address: address}, Locale: "en"}
	for range cc {
		t.CC = append(t.CC, Address{"cc@example.test"})
	}
	for range bcc {
		t.BCC = append(t.BCC, Address{"bcc@example.test"})
	}
	return t
}

func addressesOf(chunks [][]Target) [][]string {
	var result [][]string
	for _, chunk := range chunks {
		var names []string
		for _, t := range chunk {
			names = append(names, t.Address)
		}
		result = append(result, names)
	}
	return result
}

func TestCutByAddresses(t *testing.T) {
	tests := []struct {
		name  string
		input []Target
		limit int
		want  [][]string
	}{
		{"one recipient per batch", []Target{target("a", 0, 0), target("b", 0, 0)}, 1, [][]string{{"a"}, {"b"}}},
		{"fits one batch", []Target{target("a", 0, 0), target("b", 0, 0)}, 500, [][]string{{"a", "b"}}},
		{"copies count as addresses", []Target{target("a", 1, 1), target("b", 0, 0)}, 3, [][]string{{"a"}, {"b"}}},
		{"a recipient is never split", []Target{target("a", 5, 0)}, 2, [][]string{{"a"}}},
		{"empty", nil, 10, nil},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := addressesOf(cutByAddresses(test.input, test.limit))
			if !reflect.DeepEqual(got, test.want) {
				t.Errorf("got %v, want %v", got, test.want)
			}
		})
	}
}

func TestGroupTargetsByLocaleAndTime(t *testing.T) {
	later := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	ar := target("c", 0, 0)
	ar.Locale = "ar"
	scheduled := target("b", 0, 0)
	scheduled.SendAt = &later

	groups := groupTargets([]Target{target("a", 0, 0), scheduled, ar, target("d", 0, 0)}, nil)
	var names [][]string
	for _, g := range groups {
		var addresses []string
		for _, t := range g {
			addresses = append(addresses, t.Address)
		}
		names = append(names, addresses)
	}
	want := [][]string{{"a", "d"}, {"b"}, {"c"}}
	if !reflect.DeepEqual(names, want) {
		t.Fatalf("groups = %v, want %v", names, want)
	}
}
