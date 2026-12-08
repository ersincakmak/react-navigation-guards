export interface PathRegistryConfig {
  /** Screens of the root navigator(s): `{ Key: 'path' }` maps. */
  root: Record<string, string>[];
  /**
   * Screens that live inside a container navigator (e.g. tabs). A container
   * may itself be listed inside another one: `auth > tabs > home`.
   */
  nested: { container: string; paths: Record<string, string> }[];
  /** Route names that are navigators, not screens: never in the access map. */
  containers: string[];
}

interface RouteTarget {
  name: string;
  params?: object;
}

/**
 * The paths the app registers, when route names ARE the server's screen paths.
 * Give it to `createNavigationGuards({ registry })`: the guards then know which
 * paths exist (`isKnown`) and how to open one that sits inside nested
 * navigators (`toRoute('home')` → `{ name: 'auth', params: { screen: 'tabs', params: { screen: 'home' } } }`).
 */
export function createPathRegistry({ root, nested, containers }: PathRegistryConfig) {
  const parentOf = new Map<string, string>();
  nested.forEach(({ container, paths }) => Object.values(paths).forEach((p) => parentOf.set(p, container)));
  const known = new Set(
    [...root.flatMap((r) => Object.values(r)), ...parentOf.keys()].filter((p) => !containers.includes(p)),
  );
  const containerNames = new Set([...containers, ...nested.map((n) => n.container)]);
  /** The route to navigate to from the root; `params` stays the innermost params object. */
  const toRoute = (path: string, params?: object): RouteTarget => {
    let route: RouteTarget = { name: path, params };
    const seen = new Set<string>([path]);
    for (let parent = parentOf.get(path); parent && !seen.has(parent); parent = parentOf.get(parent)) {
      seen.add(parent);
      route = { name: parent, params: { screen: route.name, params: route.params } };
    }
    return route;
  };
  return {
    known,
    isKnown: (path: string) => known.has(path),
    /** Is this route name a navigator (listed in `containers`, or the `container` of a `nested` entry)? */
    isContainer: (path: string) => containerNames.has(path),
    containerOf: (path: string) => parentOf.get(path),
    toRoute,
  };
}

export type PathRegistry = ReturnType<typeof createPathRegistry>;
