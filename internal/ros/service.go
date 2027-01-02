package ros

import (
	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

// Service orchestrates RouterOS profile storage and path resolution.
type Service struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager
}
