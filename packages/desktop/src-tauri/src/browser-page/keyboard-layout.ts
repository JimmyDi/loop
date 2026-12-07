import type { PageRequest } from "./types";
export const keyboardLayout = ({ key: pressedKey, code: physicalCode, modifiers }: PageRequest) => {
  if (
    typeof pressedKey !== "string" ||
    !pressedKey ||
    pressedKey.length > 64 ||
    /\p{Cc}/u.test(pressedKey)
  )
    return { error: "Invalid browser key" };
  const key = pressedKey === "Space" ? " " : pressedKey;
  // Infer physical codes for the US layout. Other layouts can supply an explicit code.
  const punctuation: [string, [string, number]][] = [
    ["`~", ["Backquote", 192]],
    ["-_", ["Minus", 189]],
    ["=+", ["Equal", 187]],
    ["[{", ["BracketLeft", 219]],
    ["]}", ["BracketRight", 221]],
    ["\\|", ["Backslash", 220]],
    [";:", ["Semicolon", 186]],
    ["'\"", ["Quote", 222]],
    [",<", ["Comma", 188]],
    [".>", ["Period", 190]],
    ["/?", ["Slash", 191]],
  ];
  const namedKeys = new Map([
    ["Backspace", 8],
    ["Tab", 9],
    ["Enter", 13],
    ["Shift", 16],
    ["Control", 17],
    ["Alt", 18],
    ["Pause", 19],
    ["CapsLock", 20],
    ["Escape", 27],
    ["PageUp", 33],
    ["PageDown", 34],
    ["End", 35],
    ["Home", 36],
    ["ArrowLeft", 37],
    ["ArrowUp", 38],
    ["ArrowRight", 39],
    ["ArrowDown", 40],
    ["PrintScreen", 44],
    ["Insert", 45],
    ["Delete", 46],
    ["Meta", 91],
    ["ContextMenu", 93],
    ["NumLock", 144],
    ["ScrollLock", 145],
    ["BrowserBack", 166],
    ["BrowserForward", 167],
    ["BrowserRefresh", 168],
    ["BrowserStop", 169],
    ["BrowserSearch", 170],
    ["BrowserFavorites", 171],
    ["BrowserHome", 172],
    ["AudioVolumeMute", 173],
    ["AudioVolumeDown", 174],
    ["AudioVolumeUp", 175],
    ["MediaTrackNext", 176],
    ["MediaTrackPrevious", 177],
    ["MediaStop", 178],
    ["MediaPlayPause", 179],
  ]);
  const modifierKeys = ["Shift", "Control", "Alt", "Meta"];
  const shiftedDigit = ")!@#$%^&*(".indexOf(key);
  const symbol = key.length === 1 && punctuation.find(([pair]) => pair.includes(key));
  let code = "";
  let keyCode = 0;
  let shifted = false;
  if (/^[a-z]$/i.test(key)) {
    code = "Key" + key.toUpperCase();
    keyCode = code.charCodeAt(3);
    shifted = key === code[3];
  } else if (shiftedDigit >= 0 || /^[0-9]$/.test(key)) {
    shifted = shiftedDigit >= 0;
    const digit = shifted ? shiftedDigit : Number(key);
    code = "Digit" + digit;
    keyCode = 48 + digit;
  } else if (symbol) {
    [code, keyCode] = symbol[1];
    shifted = key === symbol[0][1];
  } else if (/^F(?:[1-9]|1\d|2[0-4])$/.test(key)) {
    code = key;
    keyCode = 111 + Number(key.slice(1));
  } else if (key === " ") {
    code = "Space";
    keyCode = 32;
  } else if (namedKeys.has(key)) {
    code = modifierKeys.includes(key) ? key + "Left" : key;
    keyCode = namedKeys.get(key)!;
  }
  if (physicalCode != null) {
    if (typeof physicalCode !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(physicalCode))
      return { error: "Invalid physical key code" };
    code = physicalCode;
  }
  if (
    modifiers != null &&
    (!Array.isArray(modifiers) ||
      modifiers.length > 4 ||
      modifiers.some((modifier) => !modifierKeys.includes(modifier)))
  )
    return { error: "Invalid key modifiers" };
  const keyLocation = code.startsWith("Numpad")
    ? 3
    : modifierKeys.some((name) => code === name + "Right")
      ? 2
      : modifierKeys.some((name) => code === name + "Left")
        ? 1
        : 0;
  const numpadCodes = new Map([
    ["NumpadMultiply", 106],
    ["NumpadAdd", 107],
    ["NumpadComma", 108],
    ["NumpadSubtract", 109],
    ["NumpadDecimal", 110],
    ["NumpadDivide", 111],
  ]);
  if (/^Numpad[0-9]$/.test(code) && /^[0-9]$/.test(key)) keyCode = 96 + Number(code[6]);
  else if (numpadCodes.has(code)) keyCode = numpadCodes.get(code)!;
  return { key, code, keyCode, keyLocation, shifted };
};
