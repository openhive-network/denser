/**
 * The commands the fixture configs start a Next.js standalone build with. They run in the app's
 * directory, as Playwright's webServer does, and only read its public/: several runs on one
 * checkout, each with a build of its own, start from it at the same time.
 */

/**
 * `node server.js` of a Next.js standalone build in `nextDir`, after copying
 * in the static files and public/ the build leaves out.
 */
export function standaloneServerCommand(app: string, nextDir = '.next') {
  const appDir = `${nextDir}/standalone/apps/${app}`;
  return [
    `rm -rf ${appDir}/.next/static ${appDir}/public`,
    `cp -r ${nextDir}/static ${appDir}/.next/static`,
    `cp -r public ${appDir}/public`,
    prebuiltStandaloneServerCommand(appDir)
  ].join(' && ');
}

/**
 * `node server.js` of a standalone app directory whose static files and
 * public/ are already in place, as in an image's /app/apps/<app>.
 *
 * react-env first writes the server's own environment over the __ENV.js in
 * that public/, which holds the build's values (e.g. the REACT_APP_API_ENDPOINT
 * of .env.local instead of the test's API). It takes --dest relative to the
 * working directory only, and appDir may be absolute.
 */
export function prebuiltStandaloneServerCommand(appDir: string) {
  const envDir = `"$(node -p "path.relative('', process.argv[1])" ${appDir}/public)"`;
  return `react-env --dest ${envDir} -- node ${appDir}/server.js`;
}
