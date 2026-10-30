import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cast } from '../src/lib/cast';
import { banners, wideBanners } from '../src/lib/banner';
import { darkTheme, lightTheme } from '../src/lib/theme';
import { runInNewContext } from 'node:vm';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';

describe('build output', () => {
  it('index.html shows the latest comic image with its alt text', () => {
    execSync('npm run build', { stdio: 'pipe' });
    const html = readFileSync('dist/index.html', 'utf8');
    const img = html.match(/<img[^>]*>/g)?.find((t) => t.includes('/comics/0002-human.png'));
    expect(img).toBeDefined();
    expect(img).toContain('alt="Ailan shows off his new human appearance to Max and Roko."');
  });

  it('renders a linked, accessible 6:1 banner on every page and ships every rotation image', () => {
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', 'comic/1/index.html', 'comic/2/index.html']) {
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
    for (const n of [1, 2]) expect(existsSync(`dist/comic/${n}/index.html`)).toBe(true);
    const html1 = readFileSync('dist/comic/1/index.html', 'utf8');
    expect(html1).toContain('href="/comic/2"');
    expect(html1).not.toContain('data-nav="prev"');
    const html2 = readFileSync('dist/comic/2/index.html', 'utf8');
    expect(html2).toContain('href="/comic/1"');
    expect(html2).not.toContain('data-nav="next"');
  });

  it('renders comic social metadata and RSS discovery on every page', () => {
    const html = readFileSync('dist/comic/1/index.html', 'utf8');
    expect(html).toContain('<title>Roko&#39;s Basilisk</title>');
    for (const [property, value] of Object.entries({
      'og:title': "Roko's Basilisk",
      'og:description': 'Roko storms into the apartment, worried about whether an NVidia customer helped create him.',
      'og:image': 'http://localhost:4321/comics/0001-nvidia.png',
      'og:url': 'http://localhost:4321/comic/1/',
      'og:type': 'website',
    })) expect(html).toContain(`property="${property}" content="${value}"`);
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', ...[1, 2].map((n) => `comic/${n}/index.html`)]) {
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
    expect(items).toHaveLength(2);
    expect(items.map((item: { title: string }) => item.title)).toEqual(['More Human than Human', "Roko's Basilisk"]);
    items.forEach((item: { link: string; description: string }, index: number) => {
      expect(item.link).toMatch(new RegExp(`^http://localhost:4321/comic/${2 - index}/?$`));
      expect(item.description).toMatch(/<img src="http:\/\/localhost:4321\/comics\/[^ "]+\.png" alt="[^"]+"/);
    });
  });

  it('renders the chronological archive with linked thumbnails, metadata and current navigation', () => {
    const html = readFileSync('dist/archive/index.html', 'utf8');
    const entries = [...html.matchAll(/<a\b[^>]*href="\/comic\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)];
    expect(entries.map((entry) => Number(entry[1]))).toEqual([1, 2]);
    const expected = [
      ['Roko&#39;s Basilisk', '/comics/0001-nvidia.png', 'Roko storms into the apartment, worried about whether an NVidia customer helped create him.'],
      ['More Human than Human', '/comics/0002-human.png', 'Ailan shows off his new human appearance to Max and Roko.'],
    ];
    entries.forEach((entry, index) => {
      const [, , body] = entry;
      const [title, image, alt] = expected[index];
      expect(body).toContain(`#${index + 1}`);
      expect(body).toContain(title);
      expect(body).not.toContain('<time');
      const img = body.match(/<img\b[^>]*>/)?.[0];
      expect(img).toContain(`src="${image}"`);
      expect(img).toContain(`alt="${alt}"`);
    });
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];
    expect(header).toMatch(/<a\b[^>]*href="\/archive"[^>]*aria-current="page"[^>]*>Archive<\/a>/);
    expect(readFileSync('dist/index.html', 'utf8')).not.toMatch(/href="\/archive"[^>]*aria-current="page"/);
  });

  it('styles every page with the warm theme and the self-hosted fonts', () => {
    for (const file of ['index.html', '404.html', 'about/index.html', 'archive/index.html', 'comic/1/index.html']) {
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
    expect(article).toMatch(/Comic #2/);
    expect(article).toMatch(/<h1\b[^>]*>More Human than Human<\/h1>/);
    expect(article).toMatch(/<[a-z]+\b[^>]*class="speaker[^"]*"[^>]*>Ailan<\/[a-z]+>\s*Hey gang!/);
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
    const expectedAppearances: Record<string, number[]> = {
      roko: [1, 2], max: [1, 2], ailan: [2], chinese_room: [1],
    };
    const approvedScenes: Record<string, string> = {
      roko: 'roko-bio-v3', max: 'max-bio-v2', ailan: 'ailan-bio-v2', chinese_room: 'chinese-room-bio-v1',
    };
    for (const [, key, body] of cards) {
      expect(body).toMatch(/<img\b[^>]*alt="[^"]+"/);
      expect([...body.matchAll(/href="\/comic\/(\d+)"/g)].map((match) => Number(match[1])))
        .toEqual(expectedAppearances[key]);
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
