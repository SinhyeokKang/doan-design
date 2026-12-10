//go:build windows

package cli

import (
	"os"

	"golang.org/x/sys/windows"
)

// ownedByUser compares the path's owner SID with this process's user; Windows has no uid to read from the FileInfo.
func ownedByUser(path string, _ os.FileInfo) bool {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return false
	}
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	owner, _, err := sd.Owner()
	return err == nil && owner != nil && owner.Equals(user.User.Sid)
}

// privateToUser checks only the owner on Windows: the mode bits Go reports carry no group or other write.
func privateToUser(path string, info os.FileInfo) bool { return ownedByUser(path, info) }

// The read-only attribute is the only write bit Go reports on Windows; ACLs are left to the write itself.
func writable(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().Perm()&0o200 != 0
}
