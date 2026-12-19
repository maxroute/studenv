import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractReadableText, isPublicAddress, MIN_ARTICLE_CHARS } from "./article-text";

const long = "Photosynthesis is the process by which plants turn light into chemical energy. ".repeat(8);

describe("extractReadableText", () => {
  it("keeps the article and drops menus, scripts and styles", () => {
    const html = `<html><head><title>Plants &amp; light</title><style>p{}</style></head><body><nav><a>Home</a><a>About us now</a></nav><script>var x=1</script><article><h1>How plants feed</h1><p>${long}</p><p>Second paragraph about chlorophyll &amp; sunlight in the leaf of every green plant.</p></article><footer>Copyright holder legal terms</footer></body></html>`;
    const { title, text } = extractReadableText(html);
    assert.equal(title, "Plants & light");
    assert.match(text, /How plants feed/);
    assert.match(text, /chlorophyll & sunlight/);
    assert.doesNotMatch(text, /var x|Copyright|About us/);
    assert.ok(text.length >= MIN_ARTICLE_CHARS);
  });

  it("falls back to the body, and gives little back for a page built by scripts", () => {
    assert.ok(extractReadableText(`<body><div><p>${long}</p></div></body>`).text.length >= MIN_ARTICLE_CHARS);
    assert.ok(extractReadableText('<body><div id="root"></div><script src="app.js"></script></body>').text.length < MIN_ARTICLE_CHARS);
  });

  it("reads numeric entities and survives broken markup", () => {
    assert.match(extractReadableText("<p>caf&#233; &#x2014; open <b>bold</p></b> and more words here today</p>").text, /café — open bold/);
  });
});

describe("isPublicAddress", () => {
  it("refuses this machine, private ranges and metadata addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "not-an-address"]) {
      assert.equal(isPublicAddress(address), false, address);
    }
  });

  it("allows ordinary public addresses", () => {
    for (const address of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111"]) assert.equal(isPublicAddress(address), true, address);
  });
});
