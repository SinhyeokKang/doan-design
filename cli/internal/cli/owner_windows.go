//go:build windows

package cli

import (
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

// tokenOwner is TOKEN_OWNER, which x/sys/windows does not declare.
type tokenOwner struct{ Owner *windows.SID }

// thisUserSIDs are the owners this process gives what it creates: its user, or the token's default owner, which is
// BUILTIN\Administrators in an elevated run.
func thisUserSIDs() ([]*windows.SID, error) {
	token := windows.GetCurrentProcessToken()
	user, err := token.GetTokenUser()
	if err != nil {
		return nil, err
	}
	sids := []*windows.SID{user.User.Sid}
	var size uint32
	_ = windows.GetTokenInformation(token, windows.TokenOwner, nil, 0, &size)
	if size > 0 {
		buf := make([]byte, size)
		if windows.GetTokenInformation(token, windows.TokenOwner, &buf[0], size, &size) == nil {
			sids = append(sids, (*tokenOwner)(unsafe.Pointer(&buf[0])).Owner)
		}
	}
	return sids, nil
}

func ownedByThisUser(owner *windows.SID) bool {
	sids, err := thisUserSIDs()
	if err != nil || owner == nil {
		return false
	}
	for _, sid := range sids {
		if owner.Equals(sid) {
			return true
		}
	}
	return false
}

// ownedByUser compares the path's owner SID with this process's user or default owner; Windows has no uid to read.
func ownedByUser(path string, _ os.FileInfo) bool {
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	owner, _, err := sd.Owner()
	return err == nil && ownedByThisUser(owner)
}

// privateToUser checks only the owner on Windows; the folder's DACL is not inspected. mkdirPrivate is what keeps other
// users out of a folder this CLI creates.
func privateToUser(path string, info os.FileInfo) bool { return ownedByUser(path, info) }

// mkdirPrivate creates path with a protected DACL that allows only this user, so a shared TEMP's inherited ACEs never
// reach it; folders made inside inherit it.
func mkdirPrivate(path string) error {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	// The owner is set too: an elevated run would otherwise give it to Administrators, which a later plain run refuses.
	sid := user.User.Sid.String()
	sd, err := windows.SecurityDescriptorFromString("O:" + sid + "D:P(A;OICI;FA;;;" + sid + ")")
	if err != nil {
		return err
	}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	attributes := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd}
	if err := windows.CreateDirectory(name, &attributes); err != nil {
		return &os.PathError{Op: "mkdir", Path: path, Err: err}
	}
	return nil
}

// The read-only attribute is the only write bit Go reports on Windows; ACLs are left to the write itself.
func writable(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().Perm()&0o200 != 0
}
