import { describe, expect, it } from 'vitest';
import { DRAWN_STYLE, drawnPage } from './prerender';

const SHELL =
  '<!doctype html>\n<html lang="en">\n  <head><script>/* theme */</script></head>\n  <body>\n' +
  '    <div id="launch" class="launch"></div>\n    <div id="root"></div>\n  </body>\n</html>\n';
const DRAWN = { markup: '<main class="screen join"><h1>Welcome</h1></main>', notice: '<p>Not loaded</p>' };

describe('join.html', () => {
  it('is the built shell with sign-in drawn in #root, marked for the theme script and the app', () => {
    const page = drawnPage(SHELL, DRAWN);
    expect(page).toContain('<html lang="en" data-prerender>');
    expect(page).toContain(
      '<div id="root" data-prerendered><main class="screen join"><h1>Welcome</h1></main></div>' +
        '<template id="drawn-failed"><p>Not loaded</p></template>',
    );
    // Its own rule for what shows, in the page: it holds even if the app's styles don't load.
    expect(page).toContain(`${DRAWN_STYLE}</head>`);
    // Everything else as built: the launch screen (shown where the page isn't right for the device),
    // the theme script, the app's own script and styles.
    expect(
      page
        .replace(' data-prerender>', '>')
        .replace(DRAWN_STYLE, '')
        .replace(/ data-prerendered>.*<\/template>/, '></div>'),
    ).toBe(SHELL);
  });

  it('hides the launch screen only where the page shows, and the page anywhere else', () => {
    expect(DRAWN_STYLE).toBe(
      "<style>html[data-prerender='on'] #launch{display:none}" +
        "html:not([data-prerender='on']) #root[data-prerendered]{display:none}</style>",
    );
  });

  it('takes the drawn page as it is, with no replacement patterns read into it', () => {
    expect(drawnPage(SHELL, { markup: "<p>$& $' $1</p>", notice: '<p>$&</p>' })).toContain(
      '<div id="root" data-prerendered><p>$& $\' $1</p></div><template id="drawn-failed"><p>$&</p></template>',
    );
  });

  it('fails the build rather than ship a page it could not draw or place', () => {
    expect(() => drawnPage(SHELL, { ...DRAWN, markup: '  ' })).toThrow(/nothing was drawn/);
    expect(() => drawnPage(SHELL, { ...DRAWN, notice: '' })).toThrow(/notice/);
    expect(() => drawnPage(SHELL.replace('<div id="root"></div>', '<div id="app"></div>'), DRAWN)).toThrow(
      /root/,
    );
    expect(() => drawnPage(SHELL.replace('<html lang="en">', '<html>'), DRAWN)).toThrow(/html/);
    expect(() => drawnPage(SHELL.replace('</head>', ''), DRAWN)).toThrow(/head/);
  });
});
