
const express = require("express");
const axios = require("axios");
const cheerio = require("cheerio");
const swaggerUi = require("swagger-ui-express");
const swaggerJsdoc = require("swagger-jsdoc");

const app = express();
app.use(express.json());

const swaggerOptions = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Shopify Insights-Fetcher API",
      version: "1.0.0",
      description:
        "API to fetch brand insights from a Shopify store without using the official Shopify API.",
    },
  },
  apis: ["./server.js"],
};
const swaggerDocs = swaggerJsdoc(swaggerOptions);
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocs));

class ShopifyScraper {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.endsWith("/")
      ? baseUrl.slice(0, -1)
      : baseUrl;
  }

  async fetchPage(url) {
    try {
      const { data } = await axios.get(url, { timeout: 10000 });
      return cheerio.load(data);
    } catch (err) {
      console.error(`Error fetching ${url}:`, err.message);
      return null;
    }
  }

  async extractProductCatalog() {
    try {
      const { data } = await axios.get(`${this.baseUrl}/products.json`, {
        timeout: 10000,
      });
      return data.products || [];
    } catch (err) {
      return [];
    }
  }

  async extractHeroProducts() {
    const $ = await this.fetchPage(this.baseUrl);
    if (!$) return [];
    const products = [];
    $("a[href*='/products/']").each((_, el) => {
      products.push({
        title: $(el).text().trim(),
        link: this.baseUrl + $(el).attr("href"),
      });
    });
    return products;
  }

  async extractPolicyPage(slug) {
    const $ = await this.fetchPage(`${this.baseUrl}/policies/${slug}`);
    if (!$) return null;
    return $("body").text().trim().slice(0, 500);
  }

  async extractAboutBrand() {
    const aboutSlugs = [
      "about",
      "about-us",
      "our-story",
      "story",
      "who-we-are",
      "brand",
    ];

    for (let slug of aboutSlugs) {
      const $ = await this.fetchPage(`${this.baseUrl}/pages/${slug}`);
      if ($) {
        const text = $("body").text().trim();
        if (text.length > 50) {
          return text.slice(0, 500);
        }
      }
    }
    return "About page not found";
  }

  async extractContactDetails() {
    const $ = await this.fetchPage(this.baseUrl);
    if (!$) return {};
    const text = $("body").text();
    const emails = text.match(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
    );
    const phones = text.match(/\+?\d[\d\s\-]{8,}/g);
    return { emails: emails || [], phones: phones || [] };
  }

  async extractSocialHandles() {
    const $ = await this.fetchPage(this.baseUrl);
    if (!$) return {};
    const links = {};
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href");
      if (href.includes("instagram.com")) links.instagram = href;
      if (href.includes("facebook.com")) links.facebook = href;
      if (href.includes("tiktok.com")) links.tiktok = href;
      if (href.includes("twitter.com")) links.twitter = href;
    });
    return links;
  }

  async buildBrandContext() {
    return {
      productCatalog: await this.extractProductCatalog(),
      heroProducts: await this.extractHeroProducts(),
      privacyPolicy: await this.extractPolicyPage("privacy-policy"),
      refundPolicy: await this.extractPolicyPage("refund-policy"),
      returnPolicy: await this.extractPolicyPage("return-policy"),
      about: await this.extractAboutBrand(),
      contacts: await this.extractContactDetails(),
      socials: await this.extractSocialHandles(),
    };
  }
}

// ---------- API Route ----------
/**
 * @swagger
 * /scrape:
 *   post:
 *     summary: Fetch Shopify store insights
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               website_url:
 *                 type: string
 *                 example: "https://memy.co.in"
 *     responses:
 *       200:
 *         description: Brand context JSON
 *       404:
 *         description: Website not reachable or too slow
 *       500:
 *         description: Internal error
 */
app.post("/scrape", async (req, res) => {
  try {
    const { website_url } = req.body;
    if (!website_url) {
      return res.status(400).json({ error: "website_url is required" });
    }

    const scraper = new ShopifyScraper(website_url);
    const brandContext = await scraper.buildBrandContext();

    if (
      !brandContext.productCatalog.length &&
      !brandContext.heroProducts.length &&
      brandContext.about === "About page not found"
    ) {
      return res
        .status(404)
        .json({ error: "Website not reachable or took too long" });
    }

    res.json(brandContext);
  } catch (err) {
    console.error("Fatal error:", err.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📑 Swagger docs at http://localhost:${PORT}/api-docs`);
});