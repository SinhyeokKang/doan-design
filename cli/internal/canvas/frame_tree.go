package canvas

import "strconv"

// FrameNumbers gives each frame its hierarchical number: siblings count from 1 in list order, and a nested
// frame's number is its parent's, a dot and its count. A parent that names no earlier frame counts as none.
// The app's canvasTree.ts frameNumbers follows the same rule (schema/fixtures/frame-tree/number-cases.json).
func FrameNumbers(parents []*int) []string {
	numbers := make([]string, len(parents))
	children := make([]int, len(parents))
	top := 0
	for i, p := range parents {
		if p != nil && *p >= 0 && *p < i {
			children[*p]++
			numbers[i] = numbers[*p] + "." + strconv.Itoa(children[*p])
		} else {
			top++
			numbers[i] = strconv.Itoa(top)
		}
	}
	return numbers
}
