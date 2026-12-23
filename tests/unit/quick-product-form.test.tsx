import {renderToStaticMarkup} from "react-dom/server";
import {expect, test, vi} from "vitest";
import {catalogCopy} from "../../src/i18n/catalog";
import {ProductCreateForm} from "../../src/ui/product-create-form";
import {ProductEditForm} from "../../src/ui/product-edit-form";

vi.mock("next/navigation", () => ({useRouter: () => ({push: vi.fn(),refresh: vi.fn()})}));
const props = (locale: "ar"|"en", trackingEnabled: boolean) => {
  const c=catalogCopy[locale];
  return {listContext:{search:""},storeId:"store",userId:"owner",locale,trackingEnabled,primaryLocale:"ar" as const, disabled:false, mediaAvailable:false, csrf:"synthetic",categories:[],errors:{}, labels:c.labels,common:c.common,categoryCopy:c.categories};
};
const legacy = {id:"p",categoryId:"c",nameAr:"شاي",nameEn:"Tea",descriptionAr:"اختبار",descriptionEn:"Test",slug:"tea",priceMinor:1500,onHand:0,saleEnabled:true,featuredOffer:false,imageMediaId:null,imageMediaIds:[],status:"draft" as const,revision:0};
test.each(["ar","en"] as const)("minimal %s form: one authored name, two distinct actions, empty category allowed",locale=>{
  const c=catalogCopy[locale];
  const html=renderToStaticMarkup(<ProductCreateForm {...props(locale,false)} currency="EGP" copy={c.products} visibilityCopy={c.product}/>);
  expect(html).toContain('id="new-product-name"');
  expect(html).not.toMatch(/id="new-product-name-(ar|en)"/);
  expect(html).toContain(c.common.productForm.contentLocale);
  expect(html).not.toContain('id="new-product-description-locale"');
  expect(html).not.toContain('id="new-product-stock"');
  expect(html).toContain(c.common.productForm.addPublish);
  expect(html).toContain(c.common.productForm.saveDraft);
  expect(html).toContain(c.common.productForm.automaticCategory);
  expect(html.indexOf('id="new-product-price"')).toBeLessThan(html.indexOf(c.common.productForm.detailsTitle));
  expect(html.indexOf('id="new-product-slug"')).toBeGreaterThan(html.indexOf(c.common.productForm.detailsTitle));
  // UX spec v1.1 promotes daily commercial controls out of advanced details.
  const details = html.indexOf(c.common.productForm.detailsTitle);
  expect(details).toBeGreaterThan(0);
  expect(html.indexOf('id="new-product-category"')).toBeGreaterThan(0);
  expect(html.indexOf('id="new-product-category"')).toBeLessThan(details);
  expect(html.indexOf(c.product.saleEnabled)).toBeGreaterThan(0);
  expect(html.indexOf(c.product.saleEnabled)).toBeLessThan(details);
  expect(html.indexOf(c.product.featured)).toBeGreaterThan(html.indexOf(c.common.productForm.detailsTitle));
});
test("tracked stock remains exposed",()=>{
  const html=renderToStaticMarkup(<ProductCreateForm {...props("en",true)} currency="EGP" copy={catalogCopy.en.products} visibilityCopy={catalogCopy.en.product}/>);
  expect(html).toContain('id="new-product-stock"');
});
test("unreconciled legacy names and descriptions remain readable, not silently editable",()=>{
  const c=catalogCopy.en;
  const html=renderToStaticMarkup(<ProductEditForm {...props("en",false)} currency="EGP" product={legacy} copy={c.product} categoryAction={c.products}/>);
  expect(html).toContain("شاي"); expect(html).toContain("Tea");
  expect(html).not.toContain('id="product-name"');expect(html).not.toContain('id="product-description"');
  expect(html).toContain('id="product-price"');
  const details = html.indexOf(c.common.productForm.detailsTitle);
  expect(html.indexOf('id="product-category"')).toBeGreaterThan(0);
  expect(html.indexOf('id="product-category"')).toBeLessThan(details);
  expect(html.indexOf(c.product.saleEnabled)).toBeGreaterThan(0);
  expect(html.indexOf(c.product.saleEnabled)).toBeLessThan(details);
  expect(html).not.toContain('id="product-name-locale"');
  expect(html).not.toContain('id="product-description-locale"');
});
test("store or dashboard language does not select the authored field",()=>{
  const product={...legacy,name:"Original",description:"الوصف",nameLocale:"en" as const,descriptionLocale:"ar" as const};
  for(const locale of ["en","ar"] as const){
    const c=catalogCopy[locale];
    const html=renderToStaticMarkup(<ProductEditForm {...props(locale,false)} currency="EGP" product={product} copy={c.product} categoryAction={c.products}/>);
    expect(html).toContain('value="Original"');expect(html).toContain("الوصف");
    expect(html).not.toMatch(/id="product-name-(ar|en)"/);
  }
});

test("partial legacy content exposes only the independent original-language field", () => {
  const c = catalogCopy.en;
  const nameOnly = { ...legacy, name: "Canonical name", nameLocale: "en" as const };
  const descriptionOnly = { ...legacy, description: "Original description", descriptionLocale: "en" as const };
  const html = (product: typeof nameOnly | typeof descriptionOnly) => renderToStaticMarkup(
    <ProductEditForm {...props("en", false)} currency="EGP" product={product} copy={c.product} categoryAction={c.products} />,
  );
  expect(html(nameOnly)).toContain(c.common.productForm.nameLocale);
  expect(html(nameOnly)).not.toContain('id="product-description-locale"');
  expect(html(nameOnly)).not.toContain(c.common.productForm.contentLocale);
  expect(html(descriptionOnly)).toContain(c.common.productForm.descriptionLocale);
  expect(html(descriptionOnly)).not.toContain('id="product-name-locale"');
  expect(html(descriptionOnly)).not.toContain(c.common.productForm.contentLocale);
});
