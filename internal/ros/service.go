package ros

import (
	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

// Service orchestrates RouterOS profile storage and path resolution.
type Service struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager
}
