import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSources, linkCitations, siteName, logoUrl } from '../src/citations.ts';

const reply = 'Shares rose [1] on trade news [2][3].\n\nSources:\n- [1] Yahoo Finance: https://finance.yahoo.com/quote/NVDA/news/\n- [3] Reuters: https://www.reuters.com/markets/companies/NVDA.O/';

test('the Sources block is separated from the answer and keeps its real numbers', () => {
  const { body, sources } = splitSources(reply);
  assert.equal(body, 'Shares rose [1] on trade news [2][3].');
  assert.deepEqual(sources, [
    { n: 1, title: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/NVDA/news/' },
    { n: 3, title: 'Reuters', url: 'https://www.reuters.com/markets/companies/NVDA.O/' },
  ]);
});

test('lines without a number are numbered by position, and titles may contain colons', () => {
  const { sources } = splitSources('Hi\n\nSources:\n- Why: a guide: https://a.example.org/x\n- B: https://b.example.org/');
  assert.deepEqual(sources, [
    { n: 1, title: 'Why: a guide', url: 'https://a.example.org/x' },
    { n: 2, title: 'B', url: 'https://b.example.org/' },
  ]);
});

test('only web addresses become links', () => {
  const { sources } = splitSources('Hi\n\nSources:\n- [1] Bad: javascript:alert(1)\n- [2] File: file:///C:/secret.txt\n- [3] Good: https://ok.example.org/');
  assert.deepEqual(sources.map(s => s.url), ['https://ok.example.org/']);
});

test('text that merely mentions Sources is left alone', () => {
  const text = 'My Sources: are many.\nThey are all good.';
  assert.deepEqual(splitSources(text), { body: text, sources: [] });
  assert.deepEqual(splitSources('Plain answer.'), { body: 'Plain answer.', sources: [] });
});

test('a Sources block followed by more writing is not a Sources block', () => {
  const text = 'Intro\n\nSources:\n- [1] A: https://a.example.org/\n\nAnd then I kept talking.';
  assert.deepEqual(splitSources(text), { body: text, sources: [] });
});

test('[n] markers become links, groups too, and unknown numbers stay text', () => {
  const { body, sources } = splitSources(reply);
  const [s1, s3] = sources;
  assert.deepEqual(linkCitations(body, sources), ['Shares rose ', s1, ' on trade news [2]', s3, '.']);
  assert.deepEqual(linkCitations('See [1, 3] and [9].', sources), ['See ', s1, s3, ' and [9].']);
  assert.deepEqual(linkCitations('No sources [1].', []), ['No sources [1].']);
});

test('site names read like ChatGPT chips', () => {
  assert.equal(siteName('https://finance.yahoo.com/quote/NVDA/news/'), 'Yahoo');
  assert.equal(siteName('https://www.reuters.com/markets/'), 'Reuters');
  assert.equal(siteName('https://en.wikipedia.org/wiki/France'), 'Wikipedia');
  assert.equal(siteName('https://www.bbc.co.uk/news'), 'BBC');
  assert.equal(siteName('https://www.cnn.com/'), 'CNN');
  assert.equal(siteName('not a url'), 'Source');
});

test('a site logo comes from the icon service, by host name only', () => {
  assert.equal(logoUrl('https://www.reuters.com/markets/companies/NVDA.O/?x=1#y'), 'https://icons.duckduckgo.com/ip3/www.reuters.com.ico');
  assert.equal(logoUrl('https://en.wikipedia.org:8443/wiki/France'), 'https://icons.duckduckgo.com/ip3/en.wikipedia.org.ico');
  assert.equal(logoUrl('not a url'), null);
  assert.equal(logoUrl('javascript:alert(1)'), null);
  assert.equal(logoUrl('http://127.0.0.1/admin'), null, 'private addresses are never sent out');
  assert.equal(logoUrl('http://localhost:8787/'), null);
});
