EMBER & SALT - restaurant website (real time)

Folder layout - keep it exactly like this, the pages link to each other through it
  server.js
  package.json
  private/manager-panel.html   (manager screen - only sent to a logged-in manager)
  public/
    index.html  menu.html  login.html  account.html  manager.html  gallery.html
    css/style.css
    js/app.js
    images/hero.jpg, dish-1.jpg ...        (your photos)
    images/gallery/g1.jpg ...

Run it
  1. Install Node.js (v18 or newer)
  2. In this folder:  npm install
  3. npm start        then open http://localhost:3000
  Always use that address. Opening the .html files by double-click will not work,
  because the pages need the server for the menu, orders and login.

Real time (no page refresh needed)
  - Manager dashboard: a new order pops up instantly with a sound
  - Customers: the order status changes live on the confirmation screen and My Orders
  - Menu: when the manager edits prices or sells out a dish, customers see it at once

Manager login (change it before going live!)
  email:    manager@restaurant.local
  password: change-me-123
  To set your own, delete data.json and start with:
  MANAGER_EMAIL=you@example.com MANAGER_PASSWORD=yourpassword npm start

Your details
  WhatsApp number, email, address, hours and the restaurant name are at the top of public/js/app.js

Photos (use high-resolution JPGs, around 2000px wide)
  Until a photo exists, a dark tile with the dish name is shown instead.
