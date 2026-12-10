package export

import "strings"

// insideFinalRoot reports whether final lies strictly under root; both come from GetFinalPathNameByHandle, so they
// share one spelling, and Windows paths compare without case.
func insideFinalRoot(root, final string) bool {
	root = strings.ToLower(strings.TrimRight(root, `\`)) + `\`
	final = strings.ToLower(final)
	return len(final) > len(root) && strings.HasPrefix(final, root)
}
