const barrier = (text: string, loginPage: boolean) => {
  if (
    /^(?:access denied|too many requests|access restricted|访问受限|访问过于频繁|操作过于频繁|账号已被限制)(?:[，。.!！,\s]|$)/im.test(
      text,
    )
  )
    return "Browser paused: access restricted";
  if (
    /^(?:security verification|verify you are human|安全验证|请完成安全验证|请完成验证|拖动滑块完成验证)(?:[，。.!！,\s]|$)/im.test(
      text,
    )
  )
    return "Browser paused: verification required";
  if (
    /^(?:session expired|please sign in to continue|登录已过期|登录失效|请重新登录|请先登录)(?:[，。.!！,\s]|$)/im.test(
      text,
    ) ||
    (loginPage && /sign in|log in|登录/i.test(text)) ||
    (text.includes("扫码登录") && text.includes("短信登录"))
  )
    return "Browser paused: sign-in required";
};

export const pageBarrier = () => {
  const loginPage = /\/(?:login|signin|sign-in)(?:\/|$)/i.test(location.pathname);
  const primary = barrier(document.title || "", loginPage);
  if (primary) return primary;
  const dialog = document.querySelector?.<HTMLElement>(
    'dialog[open], [aria-modal="true"], [role="alertdialog"]',
  );
  if (
    dialog &&
    dialog.getClientRects().length &&
    getComputedStyle(dialog).visibility === "visible"
  ) {
    const status = barrier(dialog.innerText.trim().slice(0, 800), loginPage);
    if (status) return status;
  }
  const body = document.body?.innerText?.trim() || "";
  if (loginPage || body.length < 800) return barrier(body.slice(0, 800), loginPage);
};
