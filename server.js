// import express from "express";
// import fetch from "node-fetch";
// import * as cheerio from "cheerio";

// const app = express();

// app.get("/proxy", async (req, res) => {
//   try {
//     const targetUrl = "https://tasnimnews.com"; // ← آدرس سایت هدف را اینجا بگذار
//     const InsideUrl = "/fa/news/1404/08/18/3443576/پاکستان-در-برابر-تهدیدات-تروریستی-از-خاک-افغانستان-هیچ-گذشتی-نخواهیم-کرد";

//     const response = await fetch(targetUrl+InsideUrl);
//     const html = await response.text();

//     const $ = cheerio.load(html);

//     // اصلاح همه‌ی تگ‌هایی که مسیر نسبی دارند
//     $("link[href]").each((_, el) => {
//       const href = $(el).attr("href");
//       if (href.startsWith("/")) $(el).attr("href", targetUrl + href);
//     });

//     $("script[src]").each((_, el) => {
//       const src = $(el).attr("src");
//       if (src.startsWith("/")) $(el).attr("src", targetUrl + src);
//     });

//     $("img[src]").each((_, el) => {
//       const src = $(el).attr("src");
//       if (src.startsWith("/")) $(el).attr("src", targetUrl + src);
//     });

//     $("a[href]").each((_, el) => {
//       const href = $(el).attr("href");
//       if (href.startsWith("/")) $(el).attr("href", targetUrl + href);
//     });

//     // خروجی نهایی HTML با لینک‌های اصلاح‌شده
//     res.send($.html());
//   } catch (err) {
//     console.error(err);
//     res.status(500).send("خطا در دریافت محتوا");
//   }
// });

// app.listen(3000, () => {
//   console.log("✅ Proxy server running at http://localhost:3000/proxy");
// });



// server.js (ES module)
import express from "express";
import fetch from "node-fetch";
import * as cheerio from "cheerio";

const app = express();

// helper: resolve a possibly-relative url against baseUrl
function resolveUrl(raw, baseUrl) {
  if (!raw) return raw;

  raw = raw.trim();

  // ignore data:, mailto:, tel:, javascript:
  if (/^(data:|mailto:|tel:|javascript:)/i.test(raw)) return raw;

  try {
    // protocol-relative: //example.com/path
    if (raw.startsWith("//")) {
      const base = new URL(baseUrl);
      return `${base.protocol}${raw}`;
    }
    // absolute already
    const maybe = new URL(raw);
    return maybe.toString();
  } catch (e) {
    // relative -> resolve
    try {
      return new URL(raw, baseUrl).toString();
    } catch (err) {
      return raw; // fallback: return as-is
    }
  }
}

// helper: fix srcset attribute (multiple urls like "a.jpg 1x, b.jpg 2x")
function fixSrcset(srcset, baseUrl) {
  if (!srcset) return srcset;
  return srcset
    .split(",")
    .map(part => {
      const trimmed = part.trim();
      // split url and descriptor (if any)
      const spaceIndex = trimmed.search(/\s/);
      if (spaceIndex === -1) {
        return resolveUrl(trimmed, baseUrl);
      } else {
        const urlPart = trimmed.slice(0, spaceIndex);
        const desc = trimmed.slice(spaceIndex + 1);
        return `${resolveUrl(urlPart, baseUrl)} ${desc}`;
      }
    })
    .join(", ");
}

app.get("/proxy", async (req, res) => {
  try {
    const rawUrl = req.query.url;
    if (!rawUrl) {
      return res.status(400).send("Missing ?url= parameter");
    }

    // basic validation & normalization
    let target;
    try {
      target = new URL(rawUrl);
      if (!["http:", "https:"].includes(target.protocol)) {
        return res.status(400).send("Only http/https URLs are allowed");
      }
    } catch (err) {
      return res.status(400).send("Invalid URL");
    }

    // fetch the target page (forward some headers if you want)
    const fetchResp = await fetch(target.toString(), {
      headers: {
        // some sites behave differently depending on user-agent
        "User-Agent": req.headers["user-agent"] || "node-proxy"
      },
      // follow redirects by default
    });

    // if not HTML, just proxy binary/other responses (images/css/js) directly
    const contentType = fetchResp.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) {
      // pipe the response as-is
      res.status(fetchResp.status);
      fetchResp.headers.forEach((v, k) => res.setHeader(k, v));
      const buffer = await fetchResp.arrayBuffer();
      return res.send(Buffer.from(buffer));
    }

    // get final URL after redirects to use as base
    const finalUrl = fetchResp.url || target.toString();
    const baseForResolve = finalUrl; // use final (after redirect) as base

    let html = await fetchResp.text();

    // load with cheerio
    const $ = cheerio.load(html, { decodeEntities: false });

    // If page has <base href="...">, use that as base
    const baseTag = $("base[href]").attr("href");
    const baseUrl = baseTag ? new URL(baseTag, baseForResolve).toString() : baseForResolve;

    // fix <link href>
    $('link[href]').each((_, el) => {
      const $el = $(el);
      const href = $el.attr("href");
      const resolved = resolveUrl(href, baseUrl);
      $el.attr("href", resolved);
    });

    // fix <script src>
    $('script[src]').each((_, el) => {
      const $el = $(el);
      const src = $el.attr("src");
      const resolved = resolveUrl(src, baseUrl);
      $el.attr("src", resolved);
    });

    // fix <img src> and srcset
    $('img[src]').each((_, el) => {
      const $el = $(el);
      const src = $el.attr("src");
      $el.attr("src", resolveUrl(src, baseUrl));
    });
    $('img[srcset]').each((_, el) => {
      const $el = $(el);
      const ss = $el.attr("srcset");
      $el.attr("srcset", fixSrcset(ss, baseUrl));
    });

    // fix elements with srcset (picture > source)
    $('source[srcset]').each((_, el) => {
      const $el = $(el);
      const ss = $el.attr("srcset");
      $el.attr("srcset", fixSrcset(ss, baseUrl));
    });

    // fix <a href>
    $('a[href]').each((_, el) => {
      const $el = $(el);
      const href = $el.attr("href");
      // keep anchors and javascript: links as-is
      if (/^(#|javascript:|mailto:|tel:)/i.test(href || "")) return;
      $el.attr("href", resolveUrl(href, baseUrl));
    });

    $('a[href]').each((_, el) => {
        const $el = $(el);
        const href = $el.attr("href");     
      
        // اجازه بده anchors و javascript: و mailto: و tel بمونن
        if (/^(#|javascript:|mailto:|tel:)/i.test(href)) return;
      
        // resolve لینک کامل با توجه به base
        const resolved = resolveUrl(href, baseUrl);
      
        // اگر میخوای فقط لینک‌های داخل همان دامنه پراکسی بشن
        const targetUrl = new URL(resolved);
        const originalDomain = new URL(finalUrl).hostname;

       

        // اگر لینک داخلی بود، پراکسی کن، لینک خارجی مستقیم بمونه
        if (targetUrl.hostname === originalDomain) {
        //   $el.attr("href", `/proxy?url=${encodeURIComponent(resolved)}`);
        $el.attr("href", `${req.protocol}://${req.headers.host}/proxy?url=${encodeURIComponent(resolved)}`);
        } else {
          // لینک خارجی مستقیم بمونه یا target="_blank" اضافه کن
          $el.attr("href", resolved);
          $el.attr("target", "_blank");
        }
      });

    // fix inline styles with url(...) e.g. background-image: url('/img.png')
    $('[style]').each((_, el) => {
      const $el = $(el);
      const st = $el.attr("style");
      const replaced = st.replace(/url\((['"]?)(.*?)\1\)/g, (m, quote, path) => {
        const r = resolveUrl(path, baseUrl);
        return `url("${r}")`;
      });
      $el.attr("style", replaced);
    });

    // fix <style> blocks for @import or url(...)
    $('style').each((_, el) => {
      const $el = $(el);
      const css = $el.html();
      if (!css) return;
      const replaced = css
        .replace(/@import\s+(['"])(.*?)\1/g, (m, q, path) => `@import "${resolveUrl(path, baseUrl)}"`)
        .replace(/url\((['"]?)(.*?)\1\)/g, (m, q, path) => `url("${resolveUrl(path, baseUrl)}")`);
      $el.html(replaced);
    });

    // ensure any <base> tag points to baseUrl (so relative resolution in browser is correct)
    if ($('base').length === 0) {
      $('head').prepend(`<base href="${baseUrl}">`);
    } else {
      $('base').attr('href', baseUrl);
    }

    // send final HTML
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.send($.html());
  } catch (err) {
    console.error(err);
    res.status(500).send("Proxy error: " + String(err.message || err));
  }
});

app.listen(3000, () => {
  console.log("Proxy running at http://localhost:3000/proxy?url=<ENCODED_URL>");
});
