// snippet/src/safe.ts
// Wraps callbacks the browser invokes later, so a failure never reaches the host page.
export const safe =
  <A extends unknown[]>(fn: (...args: A) => void) =>
  (...args: A): void => {
    try {
      fn(...args);
    } catch {}
  };
