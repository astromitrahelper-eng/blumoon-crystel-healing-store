import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { CheckCircle2 } from 'lucide-react';
import { AccountAndOrdersView } from './components/AccountAndOrdersView';
import { AdminDashboard } from './components/AdminDashboard';
import { CartDrawer } from './components/CartDrawer';
import { ChatNowWidget } from './components/ChatNowWidget';
import { CheckoutView } from './components/CheckoutView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header, RouteView } from './components/Header';
import { HomeView } from './components/HomeView';
import { ProductDetailView } from './components/ProductDetailView';
import { ShopView } from './components/ShopView';
import { AboutView, ContactView, PoliciesView } from './components/StaticPagesView';
import {
  INITIAL_CATEGORIES,
  INITIAL_COUPONS,
  INITIAL_INVENTORY_LEDGER,
  INITIAL_PRODUCTS,
  INITIAL_SHIPPING_RULES,
  INITIAL_STORE_SETTINGS,
} from './data/seedCatalog';
import { OfflineIndicator } from './hooks/usePWAInstall';
import { translations } from './i18n/translations';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
} from './lib/firebase';
import {
  fetchCustomerOrders,
  seedInitialDatabaseIfEmpty,
  updateUserPreferences,
  upsertUserProfile,
} from './lib/firestoreService';
import {
  AdminRole,
  AuditLog,
  CartItem,
  Category,
  Coupon,
  CustomerAddress,
  ExpenseEntry,
  InventoryLedgerEntry,
  Lang,
  Order,
  Product,
  Review,
  ShippingRule,
  StoreSettings,
  SupportInquiry,
  UserProfile,
} from './types/store';

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('bluemoon_lang');
    return saved === 'en' ? 'en' : 'as';
  });

  const [activeView, setActiveView] = useState<RouteView>('home');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedProductSlug, setSelectedProductSlug] = useState<string>('');
  const [accountTab, setAccountTab] = useState<'profile' | 'orders' | 'addresses' | 'wishlist'>(
    'orders'
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>(() => loadStorage('bluemoon_cart', []));
  const [wishlistIds, setWishlistIds] = useState<string[]>(() =>
    loadStorage('bluemoon_wishlist', [])
  );
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() =>
    loadStorage('bluemoon_recent', [])
  );

  // Auth & Role State
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  // Public Firestore Catalog State
  const [settings, setSettings] = useState<StoreSettings>(INITIAL_STORE_SETTINGS);
  const [categories, setCategories] = useState<Category[]>(INITIAL_CATEGORIES);
  const [products, setProducts] = useState<Product[]>(INITIAL_PRODUCTS);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [shippingRules, setShippingRules] = useState<ShippingRule[]>(INITIAL_SHIPPING_RULES);

  // Authenticated User Data
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>(INITIAL_COUPONS);

  // Admin-Only Collections
  const [allOrders, setAllOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminRole[]>([]);
  const [ledger, setLedger] = useState<InventoryLedgerEntry[]>(INITIAL_INVENTORY_LEDGER);
  const [expenses, setExpenses] = useState<ExpenseEntry[]>([]);
  const [inquiries, setInquiries] = useState<SupportInquiry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  // Keep <html lang> and page title synced
  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('bluemoon_lang', lang);
    document.title =
      lang === 'as'
        ? 'ব্লুমুন ক্ৰিষ্টেল হিলিং ষ্ট’ৰ – প্ৰাকৃতিক স্ফটিক আৰু ৰুদ্ৰাক্ষ'
        : 'Bluemoon Crystal Healing Store – Natural Crystals & Rudraksha';
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('bluemoon_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem('bluemoon_wishlist', JSON.stringify(wishlistIds));
  }, [wishlistIds]);

  useEffect(() => {
    localStorage.setItem('bluemoon_recent', JSON.stringify(recentlyViewedIds));
  }, [recentlyViewedIds]);

  // Subscribe to Public Catalog Collections
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'store_settings', 'general'),
      (snap) => {
        if (snap.exists()) {
          const loaded = snap.data() as StoreSettings;
          setSettings({
            ...loaded,
            domain: loaded.domain?.trim() || 'blumoonckenterprise.com',
            upiId: loaded.upiId?.trim() || 'my-astroai@ptaxis',
            upiEnabled: loaded.upiEnabled ?? true,
            razorpayEnabled: false,
          });
        }
      },
      (err) => {
        console.warn('Settings snapshot fallback:', err.message);
      }
    );

    const unsubCats = onSnapshot(
      collection(db, 'categories'),
      (snap) => {
        if (!snap.empty) {
          setCategories(snap.docs.map((d) => d.data() as Category));
        }
      },
      (err) => {
        console.warn('Categories snapshot fallback:', err.message);
      }
    );

    const unsubProds = onSnapshot(
      collection(db, 'products'),
      (snap) => {
        if (!snap.empty) {
          setProducts(snap.docs.map((d) => d.data() as Product));
        }
      },
      (err) => {
        console.warn('Products snapshot fallback:', err.message);
      }
    );

    const unsubReviews = onSnapshot(
      collection(db, 'reviews'),
      (snap) => {
        setReviews(snap.docs.map((d) => d.data() as Review));
      },
      (err) => {
        console.warn('Reviews snapshot warning:', err.message);
      }
    );

    const unsubShipping = onSnapshot(
      collection(db, 'shipping_rules'),
      (snap) => {
        if (!snap.empty) {
          setShippingRules(snap.docs.map((d) => d.data() as ShippingRule));
        }
      },
      (err) => {
        console.warn('Shipping rules fallback:', err.message);
      }
    );

    return () => {
      unsubSettings();
      unsubCats();
      unsubProds();
      unsubReviews();
      unsubShipping();
    };
  }, []);

  // Auth Listener & Role Verification
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (!user) {
        setIsAdmin(false);
        setProfile(null);
        setAddresses([]);
        setCustomerOrders([]);
        setAuthReady(true);
        return;
      }

      try {
        await upsertUserProfile(
          user.uid,
          user.displayName || 'Customer',
          user.email || '',
          user.photoURL || undefined,
          lang
        );

        let adminFlag =
          Boolean(user.emailVerified) && user.email === PRIMARY_ADMIN_EMAIL;
        if (!adminFlag && user.emailVerified) {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', user.uid));
            adminFlag = adminSnap.exists();
          } catch {
            adminFlag = false;
          }
        }
        setIsAdmin(adminFlag);

        if (adminFlag) {
          await seedInitialDatabaseIfEmpty();
        }
      } catch (err) {
        console.error('Auth sync error:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Customer Authenticated Listeners
  useEffect(() => {
    if (!authReady || !authUser) return;

    const unsubProf = onSnapshot(
      doc(db, 'users', authUser.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.wishlistIds && data.wishlistIds.length > 0) {
            setWishlistIds(data.wishlistIds);
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${authUser.uid}`)
    );

    const unsubAddr = onSnapshot(
      collection(db, 'users', authUser.uid, 'addresses'),
      (snap) => {
        setAddresses(snap.docs.map((d) => d.data() as CustomerAddress));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${authUser.uid}/addresses`)
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('userId', '==', authUser.uid)),
      (snap) => {
        setCustomerOrders(snap.docs.map((d) => d.data() as Order));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubCoupons = onSnapshot(
      query(collection(db, 'coupons'), where('isActive', '==', true)),
      (snap) => {
        if (!snap.empty) {
          setCoupons(snap.docs.map((d) => d.data() as Coupon));
        }
      },
      () => {
        // Fallback to initial coupons
      }
    );

    return () => {
      unsubProf();
      unsubAddr();
      unsubOrders();
      unsubCoupons();
    };
  }, [authReady, authUser]);

  // Admin-Only Listeners
  useEffect(() => {
    if (!authReady || !authUser || !isAdmin) return;

    const unsubs = [
      onSnapshot(
        collection(db, 'orders'),
        (snap) => setAllOrders(snap.docs.map((d) => d.data() as Order)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
      ),
      onSnapshot(
        collection(db, 'users'),
        (snap) => setCustomers(snap.docs.map((d) => d.data() as UserProfile)),
        () => {}
      ),
      onSnapshot(
        collection(db, 'admins'),
        (snap) => setAdmins(snap.docs.map((d) => d.data() as AdminRole)),
        () => {}
      ),
      onSnapshot(
        collection(db, 'inventory_ledger'),
        (snap) => {
          if (!snap.empty) setLedger(snap.docs.map((d) => d.data() as InventoryLedgerEntry));
        },
        () => {}
      ),
      onSnapshot(
        collection(db, 'expenses'),
        (snap) => setExpenses(snap.docs.map((d) => d.data() as ExpenseEntry)),
        () => {}
      ),
      onSnapshot(
        collection(db, 'support_inquiries'),
        (snap) => setInquiries(snap.docs.map((d) => d.data() as SupportInquiry)),
        () => {}
      ),
      onSnapshot(
        collection(db, 'audit_logs'),
        (snap) => setAuditLogs(snap.docs.map((d) => d.data() as AuditLog)),
        () => {}
      ),
    ];

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, isAdmin]);

  // URL Routing Synchronization
  const syncFromPath = useCallback(() => {
    const path = window.location.pathname;
    if (path === '/shop') {
      setActiveView('shop');
      setSelectedCategoryId('all');
    } else if (path.startsWith('/category/')) {
      const slug = path.replace('/category/', '');
      const found = categories.find((c) => c.slug === slug || c.id === slug);
      setActiveView('shop');
      setSelectedCategoryId(found ? found.id : 'all');
    } else if (path.startsWith('/product/')) {
      setSelectedProductSlug(path.replace('/product/', ''));
      setActiveView('product');
    } else if (path === '/checkout') {
      setActiveView('checkout');
    } else if (path === '/account') {
      setActiveView('account');
      setAccountTab('profile');
    } else if (path === '/orders') {
      setActiveView('orders');
      setAccountTab('orders');
    } else if (path === '/about') {
      setActiveView('about');
    } else if (path === '/contact') {
      setActiveView('contact');
    } else if (path === '/policies') {
      setActiveView('policies');
    } else if (path === '/admin') {
      setActiveView('admin');
    } else {
      setActiveView('home');
    }
  }, [categories]);

  useEffect(() => {
    syncFromPath();
    window.addEventListener('popstate', syncFromPath);
    return () => window.removeEventListener('popstate', syncFromPath);
  }, [syncFromPath]);

  const navigate = (view: RouteView, param?: string) => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    let nextUrl = '/';
    if (view === 'shop') {
      const catId = param || 'all';
      setSelectedCategoryId(catId);
      if (catId !== 'all') {
        const cat = categories.find((c) => c.id === catId);
        nextUrl = `/category/${cat ? cat.slug : catId}`;
      } else {
        nextUrl = '/shop';
      }
    } else if (view === 'product' && param) {
      setSelectedProductSlug(param);
      nextUrl = `/product/${param}`;
      const prod = products.find((p) => p.slug === param);
      if (prod) {
        setRecentlyViewedIds((prev) => [prod.id, ...prev.filter((id) => id !== prod.id)].slice(0, 12));
      }
    } else if (view === 'checkout') {
      nextUrl = '/checkout';
    } else if (view === 'account') {
      setAccountTab(param === 'wishlist' ? 'wishlist' : 'profile');
      nextUrl = '/account';
    } else if (view === 'orders') {
      setAccountTab('orders');
      nextUrl = '/orders';
    } else if (view === 'about') {
      nextUrl = '/about';
    } else if (view === 'contact') {
      nextUrl = '/contact';
    } else if (view === 'policies') {
      nextUrl = '/policies';
    } else if (view === 'admin') {
      nextUrl = '/admin';
    }
    window.history.pushState({}, '', nextUrl);
    setActiveView(view);
  };

  const handleChangeLang = (newLang: Lang) => {
    setLang(newLang);
    if (authUser) {
      updateUserPreferences(authUser.uid, { preferredLang: newLang }).catch(() => {});
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      console.error('Sign in failed:', err);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    navigate('home');
  };

  const handleAddToCart = (product: Product, qty = 1, openDrawer = true) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        const nextQty = Math.min(product.stockQuantity, existing.quantity + qty);
        return prev.map((i) => (i.productId === product.id ? { ...i, quantity: nextQty } : i));
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          nameEn: product.nameEn,
          nameAs: product.nameAs,
          price: product.price,
          discountPrice: product.discountPrice,
          image: product.images[0] || '',
          quantity: Math.min(product.stockQuantity, qty),
          maxStock: product.stockQuantity,
          weightGrams: product.weightGrams,
        },
      ];
    });
    if (openDrawer) {
      setCartOpen(true);
    }
    showToast(
      lang === 'as'
        ? `${product.nameAs} কাৰ্টত যোগ কৰা হ’ল।`
        : `${product.nameEn} added to your bag.`
    );
  };

  const handleBuyNow = (product: Product, qty = 1) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        if (qty > 1) {
          const nextQty = Math.min(product.stockQuantity, existing.quantity + qty);
          return prev.map((i) => (i.productId === product.id ? { ...i, quantity: nextQty } : i));
        }
        return prev;
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          nameEn: product.nameEn,
          nameAs: product.nameAs,
          price: product.price,
          discountPrice: product.discountPrice,
          image: product.images[0] || '',
          quantity: Math.min(product.stockQuantity, qty),
          maxStock: product.stockQuantity,
          weightGrams: product.weightGrams,
        },
      ];
    });
    setCartOpen(false);
    navigate('checkout');
  };

  const handleUpdateCartQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.productId === productId ? { ...i, quantity: Math.min(i.maxStock, qty) } : i
      )
    );
  };

  const handleToggleWishlist = (productId: string) => {
    const next = wishlistIds.includes(productId)
      ? wishlistIds.filter((id) => id !== productId)
      : [productId, ...wishlistIds].slice(0, 100);
    setWishlistIds(next);
    if (authUser) {
      updateUserPreferences(authUser.uid, { wishlistIds: next }).catch(() => {});
    }
  };

  const selectedProduct =
    products.find((p) => p.slug === selectedProductSlug) || products[0];

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const t = translations[lang];

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#F7F9FC] text-[#0B1936]">
        <Header
          lang={lang}
          onChangeLang={handleChangeLang}
          activeView={activeView}
          onNavigate={navigate}
          categories={categories}
          products={products}
          cartCount={cartCount}
          wishlistCount={wishlistIds.length}
          onOpenCart={() => setCartOpen(true)}
          userEmail={authUser?.email || null}
          userName={authUser?.displayName || null}
          isAdmin={isAdmin}
          onSignIn={handleSignIn}
          settings={settings}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />

        <main className="flex-1">
          {activeView === 'home' && (
            <HomeView
              lang={lang}
              settings={settings}
              categories={categories}
              products={products}
              reviews={reviews}
              wishlistIds={wishlistIds}
              onToggleWishlist={handleToggleWishlist}
              onAddToCart={(p) => handleAddToCart(p, 1)}
              onBuyNow={(p) => handleBuyNow(p, 1)}
              onNavigate={navigate}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
            />
          )}

          {activeView === 'shop' && (
            <ShopView
              lang={lang}
              categories={categories}
              products={products}
              selectedCategoryId={selectedCategoryId}
              onSelectCategory={(catId) => navigate('shop', catId)}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              wishlistIds={wishlistIds}
              recentlyViewedIds={recentlyViewedIds}
              onToggleWishlist={handleToggleWishlist}
              onAddToCart={(p) => handleAddToCart(p, 1)}
              onBuyNow={(p) => handleBuyNow(p, 1)}
              onSelectProduct={(slug) => navigate('product', slug)}
            />
          )}

          {activeView === 'product' && selectedProduct && (
            <ProductDetailView
              lang={lang}
              product={selectedProduct}
              category={categories.find((c) => c.id === selectedProduct.categoryId)}
              relatedProducts={products
                .filter(
                  (p) =>
                    p.isActive &&
                    p.id !== selectedProduct.id &&
                    p.categoryId === selectedProduct.categoryId
                )
                .slice(0, 3)}
              categories={categories}
              reviews={reviews}
              shippingRules={shippingRules}
              wishlistIds={wishlistIds}
              userUid={authUser?.uid || null}
              userName={profile?.displayName || authUser?.displayName || null}
              onSignIn={handleSignIn}
              onToggleWishlist={handleToggleWishlist}
              onAddToCart={handleAddToCart}
              onBuyNow={(p, q) => handleBuyNow(p, q)}
              onBackToShop={() => navigate('shop', 'all')}
              onSelectProduct={(slug) => navigate('product', slug)}
              onReviewAdded={(rev) => setReviews((prev) => [rev, ...prev])}
            />
          )}

          {activeView === 'checkout' && (
            <CheckoutView
              lang={lang}
              items={cart}
              products={products}
              coupons={coupons}
              shippingRules={shippingRules}
              settings={settings}
              addresses={addresses}
              userUid={authUser?.uid || null}
              userName={profile?.displayName || authUser?.displayName || null}
              userEmail={authUser?.email || null}
              onSignIn={handleSignIn}
              onOrderPlaced={(order) => {
                showToast(`${t.checkout.orderConfirmed} (#${order.orderNumber})`);
                navigate('orders');
              }}
              onClearCart={() => setCart([])}
              onBackToShop={() => navigate('shop', 'all')}
              onOpenChat={() => setChatOpen(true)}
            />
          )}

          {(activeView === 'account' || activeView === 'orders') && (
            <AccountAndOrdersView
              lang={lang}
              initialTab={accountTab}
              userUid={authUser?.uid || null}
              userEmail={authUser?.email || null}
              profile={profile}
              addresses={addresses}
              orders={customerOrders}
              products={products}
              wishlistIds={wishlistIds}
              settings={settings}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onToggleWishlist={handleToggleWishlist}
              onAddToCart={(p) => handleAddToCart(p, 1)}
              onBuyNow={(p) => handleBuyNow(p, 1)}
              onSelectProduct={(slug) => navigate('product', slug)}
              onOrdersRefresh={() => {
                if (authUser) {
                  fetchCustomerOrders(authUser.uid).then(setCustomerOrders).catch(() => {});
                }
              }}
            />
          )}

          {activeView === 'about' && <AboutView lang={lang} settings={settings} />}

          {activeView === 'contact' && (
            <ContactView lang={lang} settings={settings} userUid={authUser?.uid || null} />
          )}

          {activeView === 'policies' && <PoliciesView lang={lang} />}

          {activeView === 'admin' && isAdmin && (
            <AdminDashboard
              lang={lang}
              products={products}
              categories={categories}
              orders={allOrders}
              customers={customers}
              admins={admins}
              coupons={coupons}
              reviews={reviews}
              shippingRules={shippingRules}
              ledger={ledger}
              expenses={expenses}
              inquiries={inquiries}
              auditLogs={auditLogs}
              settings={settings}
            />
          )}

          {activeView === 'admin' && !isAdmin && (
            <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
              <h1 className="font-display text-3xl font-semibold text-[#0B1936]">
                {t.admin.title}
              </h1>
              <p className="text-sm text-slate-600">
                {lang === 'as'
                  ? 'এই পৃষ্ঠা কেৱল অনুমোদিত প্ৰশাসকসকলৰ বাবে সংৰক্ষিত।'
                  : 'Administrator access is restricted to verified store administrators.'}
              </p>
              {!authUser && (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="rounded-lg bg-[#0B1936] px-5 py-2.5 text-sm font-medium text-white"
                >
                  {t.account.signIn}
                </button>
              )}
            </div>
          )}
        </main>

        <Footer lang={lang} settings={settings} onNavigate={navigate} />

        <CartDrawer
          open={cartOpen}
          onClose={() => setCartOpen(false)}
          lang={lang}
          items={cart}
          onUpdateQty={handleUpdateCartQty}
          onRemove={(id) => setCart((prev) => prev.filter((i) => i.productId !== id))}
          onCheckout={() => navigate('checkout')}
        />

        <ChatNowWidget
          lang={lang}
          userUid={authUser?.uid || null}
          userName={profile?.displayName || authUser?.displayName || null}
          userEmail={authUser?.email || null}
          open={chatOpen}
          onOpenChange={setChatOpen}
          hideTrigger={activeView === 'checkout'}
        />

        <OfflineIndicator lang={lang} />

        {toastMsg && (
          <div className="fixed bottom-16 right-4 z-50 flex items-center gap-2 rounded-lg bg-[#0B1936] px-4 py-3 text-xs font-medium text-white shadow-xl border border-[#D4AF37]/40 no-print">
            <CheckCircle2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
