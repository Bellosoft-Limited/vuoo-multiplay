/** Version of the SDK contract (docs/experience-sdk.md §14). Experiences declare `sdkVersion` in the manifest. */
export const SDK_VERSION = '1.4';

/**
 * Compatible when the major version is equal and the declared minor does not exceed the offered one.
 * E.g.: platform 1.1 accepts "1.0" and "1.1"; it rejects "2.0" and "1.2".
 */
export function isSupportedSdkVersion(declared: string, supported: string = SDK_VERSION): boolean {
  const parse = (version: string) => /^(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  const want = parse(declared);
  const have = parse(supported);
  if (!want || !have) return false;
  const [wantMajor, wantMinor] = want as [number, number];
  const [haveMajor, haveMinor] = have as [number, number];
  return wantMajor === haveMajor && wantMinor <= haveMinor;
}
