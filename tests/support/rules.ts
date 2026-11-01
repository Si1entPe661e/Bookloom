// The action was refused by one of Bookloom's own checks. Tests assert what
// the refusal protects (state unchanged, no request sent) instead of its
// wording; excluding programming errors keeps a broken fixture from passing.
const programmingErrors = [TypeError, ReferenceError, SyntaxError, RangeError];

export function ruleError(error: unknown): Error {
  if (!(error instanceof Error))
    throw new Error(`Expected an Error, got ${String(error)}`);
  if (programmingErrors.some((type) => error instanceof type))
    throw new Error(`Expected a refusal, got a programming error: ${error}`);
  return error;
}

export async function refused(
  action: Promise<unknown> | (() => unknown),
): Promise<Error> {
  try {
    await (typeof action === "function" ? action() : action);
  } catch (error) {
    return ruleError(error);
  }
  throw new Error("Expected the action to be refused.");
}
