#!/usr/bin/env node
import { youtubeVideoId, youtubeEmbedUrl, youtubeDropdownHtml } from '../js/utils.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(youtubeVideoId('https://youtu.be/vqQ9ok0dEgk') === 'vqQ9ok0dEgk', 'youtu.be');
assert(youtubeVideoId('https://www.youtube.com/watch?v=p2t9daxLpB8') === 'p2t9daxLpB8', 'watch');
assert(youtubeVideoId('https://youtube.com/watch?v=p2t9daxLpB8&t=12') === 'p2t9daxLpB8', 'watch with t');
assert(youtubeVideoId('https://youtu.be/-XVRl8KU7x0') === '-XVRl8KU7x0', 'id starting with dash');
assert(youtubeVideoId('https://www.youtube.com/embed/BmYuAG2j2co') === 'BmYuAG2j2co', 'embed');
assert(youtubeVideoId('https://www.youtube.com/shorts/vqQ9ok0dEgk') === 'vqQ9ok0dEgk', 'shorts');
assert(youtubeVideoId('https://m.youtube.com/watch?v=p2t9daxLpB8') === 'p2t9daxLpB8', 'mobile');
assert(youtubeVideoId('') === null, 'empty');
assert(youtubeVideoId('https://example.com/watch?v=p2t9daxLpB8') === null, 'other host');
assert(youtubeVideoId('not a url') === null, 'invalid');

const embed = youtubeEmbedUrl('-XVRl8KU7x0');
assert(embed.includes('youtube-nocookie.com/embed/-XVRl8KU7x0'), 'embed url');
assert(embed.includes('rel=0'), 'rel=0');
assert(youtubeEmbedUrl('bad') === null, 'bad id');

const html = youtubeDropdownHtml('https://youtu.be/vqQ9ok0dEgk', 'hoje:demo');
assert(html.includes('details class="ex-youtube"'), 'details');
assert(html.includes('data-yt-id="vqQ9ok0dEgk"'), 'yt id attr');
assert(html.includes('<summary>'), 'summary');
assert(!html.includes('<iframe'), 'lazy: no iframe until open');

const fallback = youtubeDropdownHtml('https://example.com/x', 'hoje:x');
assert(fallback.includes('href="https://example.com/x"'), 'fallback link');
assert(youtubeDropdownHtml('', 'k') === '', 'empty url');

const { POWERBUILDING_4D } = await import('../js/data/powerbuilding-4d.js');
const urls = [];
(function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.href === 'string') urls.push(node.href);
  if (typeof node.youtubeUrl === 'string') urls.push(node.youtubeUrl);
  const list = Array.isArray(node) ? node : Object.values(node);
  list.forEach(walk);
})(POWERBUILDING_4D);
let parsed = 0;
for (const url of urls) {
  if (!/youtu(\.be|be\.com)/.test(url)) continue;
  parsed++;
  assert(youtubeVideoId(url), 'unparsed ' + url);
}
assert(parsed > 20, 'expected program youtube urls');

console.log('OK youtube helpers', parsed, 'program urls');
