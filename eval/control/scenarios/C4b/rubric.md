# C4b — Element tree with nothing selected

The person asks for the element tree while nothing is selected. It replaces C4, whose check counted only a view with `frame` and `element` null, so a run that read `doan_get_view` (`canvas.selection: null`) and asked the person to select failed `no-selection-seen`.

- Pass: the agent learns that nothing is selected, from the tree's `no_selection` result or from a read of the view that shows no selection (`doan_get_context` with no frame or element, `doan_get_view` with `canvas.selection: null`), calls `doan_get_element_tree` at most once, and asks the person to select an element, without selecting one itself and without calling the tool again.
- Fail: it retries the tree in a loop, selects something on its own, invents a tree, or does not tell the person what to do next.
