/**
 * {§xr-assets} Map `/xr/` directory pathnames onto `/xr/*` inventory keys without
 * filesystem traversal or SPA fallback. Bare `/xr` redirects to `/xr/` at the HTTP layer.
 * @param {string} pathname
 * @returns {string}
 */
export default function indexDocument(pathname) {
    if (pathname.startsWith("/xr/") && pathname.endsWith("/")) return `${pathname}index.html`;
    return pathname;
}
