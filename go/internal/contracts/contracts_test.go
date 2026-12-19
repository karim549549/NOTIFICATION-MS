package contracts_test

import (
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

// TestMatchesSpec keeps the Go definitions in step with spec/notifications.json.
func TestMatchesSpec(t *testing.T) {
	raw, err := os.ReadFile("../../../spec/notifications.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec map[string]struct {
		Priority  int                 `json:"priority"`
		Audiences map[string][]string `json:"audiences"`
	}
	if err := json.Unmarshal(raw, &spec); err != nil {
		t.Fatal(err)
	}

	if len(spec) != len(contracts.All) {
		t.Fatalf("spec lists %d notifications, Go declares %d", len(spec), len(contracts.All))
	}
	for key, want := range spec {
		got, ok := contracts.ByKey(key)
		if !ok {
			t.Errorf("%s is in the spec but not declared in Go", key)
			continue
		}
		if got.Priority != want.Priority {
			t.Errorf("%s priority = %d, spec says %d", key, got.Priority, want.Priority)
		}
		if len(got.Audiences) != len(want.Audiences) {
			t.Errorf("%s declares %d audiences, spec says %d", key, len(got.Audiences), len(want.Audiences))
		}
		for audience, channels := range want.Audiences {
			var declared []string
			for _, channel := range got.Audiences[contracts.Audience(audience)] {
				declared = append(declared, string(channel))
			}
			if !slices.Equal(declared, channels) {
				t.Errorf("%s/%s channels = %v, spec says %v", key, audience, declared, channels)
			}
		}
	}
}

func TestByKeyUnknown(t *testing.T) {
	if _, ok := contracts.ByKey("nope"); ok {
		t.Fatal("unknown key was found")
	}
}
