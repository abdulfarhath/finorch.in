// Live run 11 (ae-search, automationexercise.com/products?search=tshirt): the page's markup, trimmed. Left: the category
// accordion (one link list per category) and the brands list; right: "Searched Products" and one `div.col-sm-4` tile per
// product (price `h2`, name `p`, "Add to cart" link; the same three again in the hover overlay; "View Product" in a one-item
// list). The grid is no list or table in the markup. Used by the ae-search bench rows (tables.test.ts keeps its own copy).
const TILE = (id: number, price: number, name: string) => `
<div class="col-sm-4"><div class="product-image-wrapper"><div class="single-products">
<div class="productinfo text-center"><img src="/get_product_picture/${id}" alt="ecommerce website products"><h2>Rs. ${price}</h2><p>${name}</p>
<a href="#" data-product-id="${id}" class="btn btn-default add-to-cart"><i class="fa fa-shopping-cart"></i>Add to cart</a></div>
<div class="product-overlay"><div class="overlay-content"><h2>Rs. ${price}</h2><p>${name}</p>
<a href="#" data-product-id="${id}" class="btn btn-default add-to-cart"><i class="fa fa-shopping-cart"></i>Add to cart</a></div></div>
</div><div class="choose"><ul class="nav nav-pills nav-justified"><li><a href="/product_details/${id}"><i class="fa fa-plus-square"></i>View Product</a></li></ul></div>
</div></div>`;

const CATEGORY = (name: string, items: string[]) => `<div class="panel panel-default"><div class="panel-heading"><h4 class="panel-title">
<a data-toggle="collapse" data-parent="#accordian" href="#${name}"><span class="badge pull-right"><i class="fa fa-plus"></i></span>${name}</a></h4></div>
<div id="${name}" class="panel-collapse collapse"><div class="panel-body"><ul>${items.map((i, k) => `<li><a href="/category_products/${k + 1}">${i} </a></li>`).join("")}</ul></div></div></div>`;

export const AE_PRODUCTS = [
  { id: 2, price: 400, name: "Men Tshirt" },
  { id: 28, price: 1000, name: "Pure Cotton V-Neck T-Shirt" },
  { id: 29, price: 1000, name: "Green Side Placket Detail T-Shirt" },
  { id: 30, price: 1500, name: "Premium Polo T-Shirts" },
  { id: 31, price: 1000, name: "Pure Cotton Neon Green Tshirt" },
  { id: 43, price: 1200, name: "GRAPHIC DESIGN MEN T SHIRT - BLUE" },
] as const;

/** The results area alone (`searched`: after the search; else "All Products" with every product). */
export const AE_GRID = (searched: boolean) => `<div class="features_items"><h2 class="title text-center">${searched ? "Searched Products" : "All Products"}</h2>
${AE_PRODUCTS.map((p) => TILE(p.id, p.price, p.name)).join("\n")}</div>`;

/** The whole body of /products (the search box filled or not; the grid). */
export const AE_PRODUCTS_BODY = (searched: boolean) => `<header id="header"><div class="shop-menu"><ul class="nav navbar-nav">
<li><a href="/"><i class="fa fa-home"></i> Home</a></li><li><a href="/products"><i class="material-icons card_travel"></i> Products</a></li>
<li><a href="/view_cart"><i class="fa fa-shopping-cart"></i> Cart</a></li><li><a href="/login"><i class="fa fa-lock"></i> Signup / Login</a></li>
<li><a href="/test_cases"><i class="fa fa-list"></i> Test Cases</a></li><li><a href="/api_list"><i class="fa fa-list"></i> API Testing</a></li>
<li><a href="/contact_us"><i class="fa fa-envelope"></i> Contact us</a></li></ul></div></header>
<section id="advertisement"><div class="container"><img src="/static/images/shop/advertisement.jpg" alt="Website for practice"></div></section>
<section><div class="container"><div class="row"><div class="input-group">
<input type="text" id="search_product" placeholder="Search Product" name="search" class="form-control input-lg">
<button type="button" id="submit_search" class="btn btn-default btn-lg"><i class="fa fa-search"></i></button></div></div></div></section>
<section><div class="container"><div class="row">
<div class="col-sm-3"><div class="left-sidebar"><h2>Category</h2><div class="panel-group category-products" id="accordian">
${CATEGORY("Women", ["Dress", "Tops", "Saree"])}${CATEGORY("Men", ["Tshirts", "Jeans"])}${CATEGORY("Kids", ["Dress", "Tops & Shirts"])}
</div><div class="brands_products"><h2>Brands</h2><div class="brands-name"><ul class="nav nav-pills nav-stacked">
${["Polo", "H&M", "Madame", "Mast & Harbour", "Babyhug", "Allen Solly Junior", "Kookie Kids", "Biba"].map((b, i) => `<li><a href="/brand_products/${b}"><span class="pull-right">(${i + 3})</span>${b}</a></li>`).join("")}
</ul></div></div></div></div>
<div class="col-sm-9 padding-right">${AE_GRID(searched)}</div></div></div></section>
<footer id="footer"><div class="footer-widget"><div class="container"><div class="row"><div class="col-sm-3 col-sm-offset-1"><div class="single-widget">
<h2>Subscription</h2><form action="#" class="searchform"><input type="email" id="susbscribe_email" placeholder="Your email address">
<button type="submit" id="subscribe" class="btn btn-default"><i class="fa fa-arrow-circle-o-right"></i></button><p>Get the most recent updates from <br />our site and be updated your self...</p></form>
</div></div></div></div></div><div class="footer-bottom"><div class="container"><div class="row"><p class="pull-left">Copyright © 2021 All rights reserved</p></div></div></div></footer>`;
