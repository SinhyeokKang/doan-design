package canvas

import "strconv"

// FrameNumbers numbers siblings from 1 under their parent ("2", "2.1"); a parent naming no earlier frame counts
// as none. canvasTree.ts frameNumbers follows the same rule (schema/fixtures/frame-tree/number-cases.json).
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
