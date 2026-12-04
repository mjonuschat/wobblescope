/**
 * Body of the inline script that sets the theme before the first paint. Put it in a
 * `<script>` in the host page's head; `storageKey` must match the ThemeProvider's.
 */
export function noFlashScript(storageKey: string): string {
  const key = JSON.stringify(storageKey);
  return `(function(){var mode=null;try{mode=localStorage.getItem(${key})}catch(e){}var dark=mode==="dark"||(mode!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",dark);document.documentElement.style.colorScheme=dark?"dark":"light"})();`;
}
