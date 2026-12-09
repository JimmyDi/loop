import { create } from "zustand";

import { readPreference, writePreference } from "../lib/preferences";

type ComposerPreferences = {
  ctrlEnterToSend: boolean;
  setCtrlEnterToSend(enabled: boolean): void;
};

export const useComposerPreferences = create<ComposerPreferences>((set) => ({
  ctrlEnterToSend: readPreference<unknown>("ctrlEnterToSend", false) === true,
  setCtrlEnterToSend: (enabled) => {
    writePreference("ctrlEnterToSend", enabled);
    set({ ctrlEnterToSend: enabled });
  },
}));
