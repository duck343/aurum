export function reveal(page, id) {
  return page.evaluate(async (target) => {
    if (location.hash === `#${target}`) history.replaceState(null, '', location.pathname);
    location.hash = target;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }, id);
}
