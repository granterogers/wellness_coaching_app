import { describe, expect, it } from 'vitest';
import { drawnPage } from './prerender';

const SHELL =
  '<!doctype html>\n<html lang="en">\n  <head><script>/* theme */</script></head>\n  <body>\n' +
  '    <div id="launch" class="launch"></div>\n    <div id="root"></div>\n  </body>\n</html>\n';

describe('join.html', () => {
  it('is the built shell with sign-in drawn in #root, marked for the theme script and the app', () => {
    const page = drawnPage(SHELL, '<main class="screen join"><h1>Welcome</h1></main>');
    expect(page).toContain('<html lang="en" data-prerender>');
    expect(page).toContain(
      '<div id="root" data-prerendered><main class="screen join"><h1>Welcome</h1></main></div>',
    );
    // Everything else as built: the launch screen (shown where the page isn't right for the device),
    // the theme script, the app's own script and styles.
    expect(page.replace(' data-prerender>', '>').replace(/ data-prerendered>.*<\/div>/, '></div>')).toBe(
      SHELL,
    );
  });

  it('takes the drawn page as it is, with no replacement patterns read into it', () => {
    expect(drawnPage(SHELL, "<p>$& $' $1</p>")).toContain(
      '<div id="root" data-prerendered><p>$& $\' $1</p></div>',
    );
  });

  it('fails the build rather than ship a page it could not draw or place', () => {
    expect(() => drawnPage(SHELL, '  ')).toThrow(/nothing was drawn/);
    expect(() =>
      drawnPage(SHELL.replace('<div id="root"></div>', '<div id="app"></div>'), '<p></p>'),
    ).toThrow(/#root|root/);
    expect(() => drawnPage(SHELL.replace('<html lang="en">', '<html>'), '<p></p>')).toThrow(/html/);
  });
});
