import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cast } from '../src/lib/cast';
import { banners, wideBanners } from '../src/lib/banner';
import { darkTheme, lightTheme } from '../src/lib/theme';
import { runInNewContext } from 'node:vm';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';

// Comic content is data, not behaviour: derive the comics from the build output
// instead of asserting on specific titles, images or numbers.
const comicNumbers = (): number[] =>
  readdirSync('dist/comic').filter((d) => /^\d+$/.test(d)).map(Number).sort((a, b) => a - b);
const latestNumber = () => comicNumbers().at(-1)!;
const comicFiles = () => comicNumbers().map((n) => `comic/${n}/index.html`);
const meta = (html: string, property: string) =>
  html.match(new RegExp(`property="${property}" content="([^"]*)"`))?.[1];

describe('build output', () => {
  it('index.html shows the latest comic image with its alt text', () => {
    // Build from a fixture so the test does not depend on the in-progress comic_src content.
    const fixture = mkdtempSync(join(tmpdir(), 'comic-src-'));
    const dir = join(fixture, '000_nvidia');
    mkdirSync(dir);
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 8 }));
    writeFileSync(join(dir, 'panels.json'), JSON.stringify({
      title: 'Fixture comic',
      panels: [{ characters: [
        { character: 'roko', dialogue: 'Hello' },
        { character: 'max', dialogue: 'Hi' },
        { character: 'ailan', dialogue: 'Hey' },
        { character: 'chinese_room', dialogue: 'Greetings' },
      ] }],
    }));
    copyFileSync('public/comics/0001-nvidia.png', join(dir, 'comic_full.png'));
    execSync('npm run build', { stdio: 'pipe', env: { ...process.env, COMIC_SRC_DIR: fixture } });
    const strip = (file: string) =>
      readFileSync(file, 'utf8').match(/<figure\b[^>]*class="strip[^"]*"[^>]*>\s*(<img[^>]*>)/)?.[1];
    const img = strip('dist/index.html');
    expect(img).toMatch(/src="\/comics\/[^"]+\.png"/);
    expect(img).toMatch(/alt="[^"]+"/);
    expect(img).toBe(strip(`dist/comic/${latestNumber()}/index.html`));
  });

  it('renders a linked, accessible 6:1 banner on every page and ships every rotation image', () => {
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', ...comicFiles()]) {
      const html = readFileSync(`dist/${file}`, 'utf8');
      expect(html).toMatch(/<a\b[^>]*href="\/"[^>]*aria-label="Searlefeld home"/);
      const image = html.match(/<img\b[^>]*id="site-banner-image"[^>]*>/)?.[0];
      expect(image).toContain(`src="${banners[0]}"`);
      expect(image).toContain('width="1620" height="270"');
      expect(image).toMatch(/alt="[^"]+"/);
      expect(html).toMatch(/<source\b[^>]*media="\(width &gt; 60rem\)"[^>]*srcset="\/banners\/apartment-wide.webp"/);
    }
    for (const banner of banners) expect(existsSync(`dist${banner}`)).toBe(true);
    for (const banner of wideBanners) expect(existsSync(`dist${banner}`)).toBe(true);
  });

  it('executes the shipped banner script across reloads, including denied storage access', () => {
    const html = readFileSync('dist/index.html', 'utf8');
    const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    let saved: string | null = null;
    const storage = { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } };
    const sources: string[] = [];
    const wideSources: string[] = [];
    for (let load = 0; load < 4; load++) {
      const image = { src: banners[0] as string };
      const source = { srcset: wideBanners[0] };
      for (const script of scripts) runInNewContext(script, {
        document: { querySelector: (selector: string) => selector === '#site-banner-image' ? image : selector === '#site-banner-wide' ? source : null },
        window: { sessionStorage: storage },
      });
      sources.push(image.src);
      wideSources.push(source.srcset);
    }
    expect(sources).toEqual([...banners, banners[0]]);
    expect(wideSources).toEqual([...wideBanners, wideBanners[0]]);
    const image = { src: banners[0] as string };
    for (const script of scripts) runInNewContext(script, {
      document: { querySelector: (selector: string) => selector === '#site-banner-image' ? image : null },
      window: { get sessionStorage() { throw new Error('denied'); } },
    });
    expect(image.src).toBe(banners[0]);
  });

  it('emits a permalink per comic with correct nav links', () => {
    const numbers = comicNumbers();
    expect(numbers.length).toBeGreaterThan(0);
    numbers.forEach((n, i) => {
      const html = readFileSync(`dist/comic/${n}/index.html`, 'utf8');
      if (i === 0) expect(html).not.toContain('data-nav="prev"');
      else expect(html).toContain(`href="/comic/${numbers[i - 1]}"`);
      if (i === numbers.length - 1) expect(html).not.toContain('data-nav="next"');
      else expect(html).toContain(`href="/comic/${numbers[i + 1]}"`);
    });
  });

  it('renders comic social metadata and RSS discovery on every page', () => {
    const n = latestNumber();
    const html = readFileSync(`dist/comic/${n}/index.html`, 'utf8');
    const title = meta(html, 'og:title');
    expect(title).toBeTruthy();
    expect(html.match(/<title>([^<]+)<\/title>/)?.[1].replaceAll('&#39;', "'")).toBe(title);
    expect(meta(html, 'og:description')).toBeTruthy();
    expect(meta(html, 'og:image')).toMatch(/^http:\/\/localhost:4321\/comics\/[^"]+\.png$/);
    expect(meta(html, 'og:url')).toBe(`http://localhost:4321/comic/${n}/`);
    expect(meta(html, 'og:type')).toBe('website');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', ...comicFiles()]) {
      const page = readFileSync(`dist/${file}`, 'utf8');
      expect(page).toMatch(/<link\b[^>]*rel="alternate"[^>]*type="application\/rss\+xml"[^>]*href="http:\/\/localhost:4321\/rss.xml"/);
      expect(page).toMatch(/<footer\b[\s\S]*href="\/rss.xml"[^>]*>RSS<\/a>[\s\S]*<\/footer>/);
    }
    expect(readFileSync('dist/index.html', 'utf8')).toContain('property="og:title" content="Searlefeld"');
  });

  it('emits valid RSS 2.0 with every comic newest first and strip images', () => {
    const xml = readFileSync('dist/rss.xml', 'utf8');
    expect(XMLValidator.validate(xml)).toBe(true);
    const feed = new XMLParser({ ignoreAttributes: false }).parse(xml);
    expect(feed.rss['@_version']).toBe('2.0');
    const items = feed.rss.channel.item;
    const numbers = comicNumbers();
    expect([items].flat()).toHaveLength(numbers.length);
    [items].flat().forEach((item: { title: string; link: string; description: string }, index: number) => {
      expect(item.title).toBeTruthy();
      expect(item.link).toMatch(new RegExp(`^http://localhost:4321/comic/${numbers[numbers.length - 1 - index]}/?$`));
      expect(item.description).toMatch(/<img src="http:\/\/localhost:4321\/comics\/[^ "]+\.png" alt="[^"]+"/);
    });
  });

  it('renders the chronological archive with linked thumbnails, metadata and current navigation', () => {
    const html = readFileSync('dist/archive/index.html', 'utf8');
    const entries = [...html.matchAll(/<a\b[^>]*href="\/comic\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)];
    const numbers = comicNumbers();
    expect(entries.map((entry) => Number(entry[1]))).toEqual(numbers);
    entries.forEach((entry, index) => {
      const [, , body] = entry;
      expect(body).toContain(`#${numbers[index]}`);
      expect(body).not.toContain('<time');
      const img = body.match(/<img\b[^>]*>/)?.[0];
      expect(img).toMatch(/src="\/comics\/[^"]+\.png"/);
      expect(img).toMatch(/alt="[^"]+"/);
    });
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];
    expect(header).toMatch(/<a\b[^>]*href="\/archive"[^>]*aria-current="page"[^>]*>Archive<\/a>/);
    expect(readFileSync('dist/index.html', 'utf8')).not.toMatch(/href="\/archive"[^>]*aria-current="page"/);
  });

  it('styles every page with the warm theme and the self-hosted fonts', () => {
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', comicFiles()[0]]) {
      const html = readFileSync(`dist/${file}`, 'utf8');
      const linked = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => readFileSync(`dist${m[1]}`, 'utf8'));
      const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
      const css = [...linked, ...inline].join('\n');
      expect(css).toMatch(new RegExp(String.raw`--bg:\s*${lightTheme.bg}`));
      expect(css).toMatch(new RegExp(String.raw`--bg:\s*${darkTheme.bg}`));
      for (const family of ['Fredoka', 'Nunito', 'IBM Plex Mono']) {
        const face = css.match(new RegExp(String.raw`@font-face\s*{[^}]*font-family:\s*['"]?${family}['"]?[^}]*}`))?.[0];
        expect(face, `${family} @font-face in ${file}`).toBeDefined();
        const url = face!.match(/url\(([^)]+\.woff2)\)/)?.[1];
        expect(url && existsSync(`dist${url}`), `${family} woff2 shipped`).toBe(true);
      }
    }
  });

  it('labels the comic with an eyebrow, speaker-tagged transcript and worded nav buttons', () => {
    const html = readFileSync('dist/index.html', 'utf8');
    const article = html.match(/<article\b[^>]*class="comic[^"]*"[^>]*>([\s\S]*?)<\/article>/)?.[1] ?? '';
    expect(article).toContain(`Comic #${latestNumber()}`);
    expect(article).toMatch(/<h1\b[^>]*>[^<]+<\/h1>/);
    expect(article).toMatch(/<[a-z]+\b[^>]*class="speaker[^"]*"[^>]*>[^<]+<\/[a-z]+>/);
    const nav = html.match(/<nav\b[^>]*class="comic-nav[^"]*"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
    for (const word of ['First', 'Prev', 'Random', 'Next', 'Latest']) expect(nav).toContain(word);
  });

  it('emits a 404 page linking home', () => {
    expect(readFileSync('dist/404.html', 'utf8')).toContain('href="/"');
  });

  it('renders the approved cast scenes and bios with appearances and navigation', () => {
    const html = readFileSync('dist/about/index.html', 'utf8');
    expect(html).toContain('Four AI thought experiments');
    expect(html).toContain('/cast/cast-portrait-v2.webp');
    const cards = [...html.matchAll(/<article\b[^>]*data-character="([^"]+)"[^>]*>([\s\S]*?)<\/article>/g)];
    expect(cards.map((card) => card[1])).toEqual(['roko', 'max', 'ailan', 'chinese_room']);
    const numbers = comicNumbers();
    const approvedScenes: Record<string, string> = {
      roko: 'roko-bio-v3', max: 'max-bio-v2', ailan: 'ailan-bio-v2', chinese_room: 'chinese-room-bio-v1',
    };
    for (const [, key, body] of cards) {
      expect(body).toMatch(/<img\b[^>]*alt="[^"]+"/);
      const appearances = [...body.matchAll(/href="\/comic\/(\d+)"/g)].map((match) => Number(match[1]));
      expect(appearances).toEqual([...appearances].sort((a, b) => a - b));
      for (const n of appearances) expect(numbers).toContain(n);
      const portrait = cast[key as keyof typeof cast].image;
      expect(body).toContain(`src="${portrait}"`);
      expect(existsSync(`dist${portrait}`)).toBe(true);
      expect(portrait).toBe(`/cast/${approvedScenes[key]}.webp`);
      expect(body).toContain('width="1254" height="1254"');
    }
    expect(cards[0][2]).toContain('The neurotic overthinker');
    expect(cards[0][2]).toMatch(/<em\b[^>]*>logistics<\/em>/);
    expect(cards[1][2]).toContain('meet their full potential as paperclip material.');
    expect(cards[2][2]).toContain('giving him the benefit of the doubt');
    expect(cards[3][2]).toContain('this collection of things has a consciousness.');
    expect(existsSync('dist/cast/cast-portrait-v2.webp')).toBe(true);
    expect(html).toMatch(/<header\b[\s\S]*href="\/about"[^>]*>About<\/a>[\s\S]*<\/header>/);
    expect(html).toMatch(/<footer\b[\s\S]*href="\/about"[^>]*>Cast<\/a>[\s\S]*<\/footer>/);
  });
}, 120000);
