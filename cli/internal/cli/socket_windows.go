//go:build windows

package cli

import (
	"errors"
	"net"
	"os"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var procWaitNamedPipe = windows.NewLazySystemDLL("kernel32.dll").NewProc("WaitNamedPipeW")

type pipeAddr string

func (a pipeAddr) Network() string { return "pipe" }
func (a pipeAddr) String() string  { return string(a) }

// pipeConn is net.Conn over an overlapped pipe handle; os.File gives it reads, writes and deadlines.
type pipeConn struct {
	*os.File
	addr pipeAddr
}

func (c *pipeConn) LocalAddr() net.Addr  { return c.addr }
func (c *pipeConn) RemoteAddr() net.Addr { return c.addr }

func openPipe(name *uint16) (windows.Handle, error) {
	return windows.CreateFile(name, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OVERLAPPED|windows.SECURITY_SQOS_PRESENT|windows.SECURITY_IDENTIFICATION, 0)
}

// waitPipe waits for a free instance; a failure that comes early is slowed so a busy loop cannot spin.
func waitPipe(name *uint16, d time.Duration) error {
	r, _, e := procWaitNamedPipe.Call(uintptr(unsafe.Pointer(name)), uintptr(d.Milliseconds()+1))
	if r == 0 {
		time.Sleep(10 * time.Millisecond)
		return e
	}
	return nil
}

// ownPipe is the Windows form of "this user's socket" (ARCHITECTURE §4): the pipe's owner SID is this process's user
// or default owner.
func ownPipe(h windows.Handle) error {
	sd, err := windows.GetSecurityInfo(h, windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return err
	}
	owner, _, err := sd.Owner()
	if err != nil {
		return err
	}
	if !ownedByThisUser(owner) {
		return errors.New("the app pipe does not belong to this user")
	}
	return nil
}

// dialApp opens the app pipe, waiting for a busy one until deadline, and checks its owner before anything is sent.
func dialApp(socket string, deadline time.Time) (net.Conn, error) {
	if err := checkLocalPipe(socket); err != nil {
		return nil, err
	}
	name, err := windows.UTF16PtrFromString(socket)
	if err != nil {
		return nil, err
	}
	h, err := retryBusyPipe(deadline, time.Now, func() (windows.Handle, error) {
		h, err := openPipe(name)
		if err != nil {
			return h, &os.PathError{Op: "open", Path: socket, Err: err}
		}
		return h, nil
	}, func(err error) bool { return errors.Is(err, windows.ERROR_PIPE_BUSY) }, func(d time.Duration) error { return waitPipe(name, d) })
	if err != nil {
		return nil, err
	}
	if err := ownPipe(h); err != nil {
		windows.CloseHandle(h)
		return nil, err
	}
	return &pipeConn{File: os.NewFile(uintptr(h), socket), addr: pipeAddr(socket)}, nil
}

// appGone reports a dial error that means no app is listening: only a missing pipe (pipeGone).
func appGone(e error) bool { return pipeGone(e) }
