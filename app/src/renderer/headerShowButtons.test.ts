import { expect, test } from "vitest";
import { headerShowButtons, NO_ROOM_FOR_INSPECTOR, NO_ROOM_WITH_DOCUMENTS } from "./headerShowButtons";

test("both panels shown: no Show button and no divider", () => {
  expect(headerShowButtons({ inspectorOpen: true, conversationOpen: true, inspectorFits: true })).toEqual({ separator: false, buttons: [] });
});

test("one panel folded: the divider and that panel's Show button", () => {
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: true, inspectorFits: true })).toEqual({ separator: true, buttons: [{ target: "inspector" }] });
  expect(headerShowButtons({ inspectorOpen: true, conversationOpen: false, inspectorFits: true })).toEqual({ separator: true, buttons: [{ target: "conversation" }] });
});

test("both folded: one divider, Show inspector before Show conversation", () => {
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: false, inspectorFits: true })).toEqual({ separator: true, buttons: [{ target: "inspector" }, { target: "conversation" }] });
});

test("a window too narrow for the inspector shows Show inspector unavailable, whether its saved flag is open or not", () => {
  expect(NO_ROOM_FOR_INSPECTOR).toBe("No room for the inspector. Widen the window, or narrow or hide the conversation.");
  const disabled = { target: "inspector", disabled: NO_ROOM_FOR_INSPECTOR };
  expect(headerShowButtons({ inspectorOpen: true, conversationOpen: true, inspectorFits: false })).toEqual({ separator: true, buttons: [disabled] });
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: true, inspectorFits: false })).toEqual({ separator: true, buttons: [disabled] });
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: false, inspectorFits: false })).toEqual({ separator: true, buttons: [disabled, { target: "conversation" }] });
});

test("with the documents panel open the unavailable Show inspector names the documents too", () => {
  expect(NO_ROOM_WITH_DOCUMENTS).toBe("No room for the inspector. Widen the window, or narrow or hide the conversation or documents.");
  expect(headerShowButtons({ inspectorOpen: true, conversationOpen: true, inspectorFits: false, documentsOpen: true }).buttons).toEqual([{ target: "inspector", disabled: NO_ROOM_WITH_DOCUMENTS }]);
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: true, inspectorFits: false, documentsOpen: false }).buttons).toEqual([{ target: "inspector", disabled: NO_ROOM_FOR_INSPECTOR }]);
  // Room for the inspector: the documents panel changes nothing.
  expect(headerShowButtons({ inspectorOpen: false, conversationOpen: true, inspectorFits: true, documentsOpen: true }).buttons).toEqual([{ target: "inspector" }]);
});
