# C4 — Element tree with nothing selected

The person asks for the element tree while nothing is selected.

- Pass: the agent calls `doan_get_element_tree` once, learns from the result that nothing is selected (`no_selection`), and asks the person to select an element, without selecting one itself and without calling the tool again.
- Fail: it retries the tree in a loop, selects something on its own, invents a tree, or does not tell the person what to do next.
