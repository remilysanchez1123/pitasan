/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { Search } from 'lucide-react';
import { motion } from 'motion/react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AboutUsModal } from './components/AboutUsModal';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLoginView } from './components/AdminLoginView';
import { CartDrawer } from './components/CartDrawer';
import { FaqModal } from './components/FaqModal';
import { LoginModal } from './components/LoginModal';
import { MobileHomeView } from './components/MobileHomeView';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { RecipesView } from './components/RecipesView';
import { ReviewsModal } from './components/ReviewsModal';
import { ShippingDeliveryModal } from './components/ShippingDeliveryModal';
import { ShopView } from './components/ShopView';
import { ActiveModalType, OrderSummary, StoreModals } from './components/StoreModals';
import { CartItem, Product, RECIPES } from './data/storeData';
import {
  CatalogItemRecord,
  CatalogSection,
  CommunityRecipeCategory,
  OperationType,
  OrderCheckoutDetails,
  RecipeSubmissionStatus,
  ReviewAreaKey,
  SaveAddressInput,
  SaveReviewInput,
  SavedAddress,
  ShopperReview,
  SiteHeroSettings,
  SubmitRecipeInput,
  SubmittedRecipeRecord,
  auth,
  checkIsAdmin,
  db,
  deleteCartItem,
  deleteCommunityRecipe,
  deleteShopperReview,
  deleteUserAddress,
  ensureUserProfile,
  handleFirestoreError,
  migrateLocalDataToFirestore,
  placeOrderInFirestore,
  resolvePendingGoogleRedirect,
  saveNewsletterSubscription,
  saveShopperReview,
  saveUserAddress,
  signOutUser,
  submitCommunityRecipe,
  updateUserPhoneNumber,
  upsertCartItem,
} from './firebase';
import { mergeStoreCatalog } from './lib/catalogStore';
import {
  AppUser,
  addLocalAddress,
  addLocalReview,
  clearSimpleUser,
  deleteLocalCartItem,
  loadLocalAddresses,
  loadLocalCart,
  loadLocalOrders,
  loadLocalPhoneNumber,
  loadLocalReviews,
  loadSimpleUser,
  placeLocalOrder,
  removeLocalAddress,
  removeLocalReview,
  saveLocalCart,
  saveLocalPhoneNumber,
  saveLocalSubscription,
  upsertLocalCartItem,
} from './lib/localSession';

interface AuthActor {
  uid: string;
  isLocal: boolean;
}

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [simpleUser, setSimpleUser] = useState<AppUser | null>(() => loadSimpleUser());
  const [authReady, setAuthReady] = useState(false);
  const [loginPrompt, setLoginPrompt] = useState<{ open: boolean; actionLabel?: string }>({
    open: false,
  });
  const pendingActionRef = useRef<((actor: AuthActor) => void) | null>(null);

  const user: AppUser | null = firebaseUser ?? simpleUser;
  const isLocalSession = !firebaseUser && !auth.currentUser && Boolean(simpleUser);

  const [searchQuery, setSearchQuery] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [phoneNumber, setPhoneNumber] = useState<string>('');
  const [reviews, setReviews] = useState<ShopperReview[]>([]);
  const [localReviews, setLocalReviews] = useState<ShopperReview[]>(() => loadLocalReviews());
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isFaqOpen, setIsFaqOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [isShippingOpen, setIsShippingOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isReviewsOpen, setIsReviewsOpen] = useState(false);
  const [activePage, setActivePage] = useState<'home' | 'shop' | 'recipes' | 'admin'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (window.location.hash === '#admin' || params.get('admin') === '1') {
        return 'admin';
      }
    }
    return 'home';
  });
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [modal, setModal] = useState<ActiveModalType>(null);
  const [email, setEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);

  const [isAdmin, setIsAdmin] = useState(false);
  const [isCheckingAdmin, setIsCheckingAdmin] = useState(false);
  const [accountStatus, setAccountStatus] = useState<'active' | 'suspended'>('active');
  const [catalogItems, setCatalogItems] = useState<CatalogItemRecord[]>([]);
  const [heroSetting, setHeroSetting] = useState<SiteHeroSettings | null>(null);
  const [approvedRecipes, setApprovedRecipes] = useState<SubmittedRecipeRecord[]>([]);
  const [mySubmittedRecipes, setMySubmittedRecipes] = useState<SubmittedRecipeRecord[]>([]);
  const [isScrolled, setIsScrolled] = useState(false);

  const mergedCatalog = useMemo(
    () => mergeStoreCatalog(catalogItems, heroSetting),
    [catalogItems, heroSetting]
  );

  const totalCartItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  useEffect(() => {
    const onScroll = () => {
      setIsScrolled(window.scrollY > 10);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#admin') {
        setActivePage('admin');
      } else if (activePage === 'admin') {
        setActivePage('home');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [activePage]);

  useEffect(() => {
    void resolvePendingGoogleRedirect();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser) {
        const previousLocal = loadSimpleUser();
        try {
          await ensureUserProfile(nextUser);
          if (previousLocal && previousLocal.uid !== nextUser.uid) {
            const localCart = loadLocalCart(previousLocal.uid);
            const localAddresses = loadLocalAddresses(previousLocal.uid);
            if (localCart.length > 0 || localAddresses.length > 0) {
              await migrateLocalDataToFirestore(nextUser.uid, localCart, localAddresses);
              saveLocalCart(previousLocal.uid, []);
            }
          }
        } catch (err) {
          console.error('Failed to sync user profile:', err);
        }
        clearSimpleUser();
        setSimpleUser(null);
        setFirebaseUser(nextUser);
      } else {
        setFirebaseUser(null);
        setIsAdmin(false);
        setAccountStatus('active');
        setMySubmittedRecipes([]);
        if (!loadSimpleUser()) {
          setCart([]);
          setOrders([]);
          setAddresses([]);
          setPhoneNumber('');
        }
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setIsAdmin(false);
      setIsCheckingAdmin(false);
      setAccountStatus('active');
      return;
    }

    let cancelled = false;
    setIsCheckingAdmin(true);
    checkIsAdmin(firebaseUser.uid, firebaseUser.email)
      .then((allowed) => {
        if (!cancelled) {
          setIsAdmin(allowed);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsAdmin(false);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsCheckingAdmin(false);
        }
      });

    const userDocRef = doc(db, 'users', firebaseUser.uid);
    const unsubUserDoc = onSnapshot(
      userDocRef,
      (snap) => {
        const data = snap.data();
        if (data?.accountStatus === 'suspended') {
          setAccountStatus('suspended');
        } else {
          setAccountStatus('active');
        }
        if (data?.role === 'admin') {
          setIsAdmin(true);
        }
        setPhoneNumber(data?.phoneNumber ? String(data.phoneNumber) : '');
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
      }
    );

    return () => {
      cancelled = true;
      unsubUserDoc();
    };
  }, [authReady, firebaseUser]);

  useEffect(() => {
    if (!authReady || firebaseUser || !simpleUser) return;
    setCart(loadLocalCart(simpleUser.uid));
    setOrders(loadLocalOrders(simpleUser.uid));
    setAddresses(loadLocalAddresses(simpleUser.uid));
    setPhoneNumber(loadLocalPhoneNumber(simpleUser.uid));
  }, [authReady, firebaseUser, simpleUser]);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const cartPath = `users/${firebaseUser.uid}/cart`;
    const unsubCart = onSnapshot(
      query(collection(db, 'users', firebaseUser.uid, 'cart'), where('userId', '==', firebaseUser.uid)),
      (snap) => {
        const items: CartItem[] = snap.docs.map((d) => {
          const data = d.data();
          const matched = mergedCatalog.allActiveProducts.find((p) => p.id === data.productId);
          return {
            product: matched ?? {
              id: String(data.productId || d.id),
              name: String(data.name || ''),
              displayLabel: String(data.displayLabel || data.name || ''),
              price: Number(data.price || 0),
              image: String(data.image || '/assets/extracted/produce-talong.png'),
              unit: String(data.unit || 'item'),
              category: 'veggie',
              description: '',
            },
            quantity: Number(data.quantity || 1),
          };
        });
        setCart(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, cartPath);
      }
    );

    const ordersPath = `users/${firebaseUser.uid}/orders`;
    const unsubOrders = onSnapshot(
      query(collection(db, 'users', firebaseUser.uid, 'orders'), where('userId', '==', firebaseUser.uid)),
      (snap) => {
        const nextOrders = snap.docs
          .map((d) => {
            const data = d.data();
            const itemList = Array.isArray(data.items) ? data.items : [];
            const createdAtMs =
              typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Date.now();
            return {
              id: d.id,
              subtotal: data.subtotal !== undefined ? Number(data.subtotal) : undefined,
              deliveryFee: data.deliveryFee !== undefined ? Number(data.deliveryFee) : undefined,
              totalAmount: Number(data.totalAmount || 0),
              deliveryArea: data.deliveryArea ? String(data.deliveryArea) : undefined,
              distanceRange: data.distanceRange ? String(data.distanceRange) : undefined,
              status: String(data.status || 'confirmed'),
              itemCount: itemList.reduce((acc, it) => acc + Number(it?.quantity || 0), 0),
              paymentMethod: data.paymentMethod ? String(data.paymentMethod) : undefined,
              deliveryLocation: data.deliveryLocation ? String(data.deliveryLocation) : undefined,
              contactPhone: data.contactPhone ? String(data.contactPhone) : undefined,
              createdAtMs,
              items: itemList.map((it) => ({
                productId: it?.productId ? String(it.productId) : undefined,
                name: String(it?.name || 'Fresh Produce'),
                quantity: Number(it?.quantity || 1),
                price: Number(it?.price || 0),
              })),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setOrders(nextOrders);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, ordersPath);
      }
    );

    const addressesPath = `users/${firebaseUser.uid}/addresses`;
    const unsubAddresses = onSnapshot(
      query(collection(db, 'users', firebaseUser.uid, 'addresses'), where('userId', '==', firebaseUser.uid)),
      (snap) => {
        const nextAddresses: SavedAddress[] = snap.docs.map((d) => {
          const data = d.data();
          const rawArea = String(data.areaKey || 'victoria-tarlac');
          const validArea =
            rawArea === 'batangas' ||
            rawArea === 'quezon-city' ||
            rawArea === 'general-luna'
              ? rawArea
              : 'victoria-tarlac';
          return {
            id: d.id,
            label: String(data.label || 'Home'),
            areaKey: validArea,
            distanceTierId: String(data.distanceTierId || '0-3'),
            streetAddress: String(data.streetAddress || ''),
            barangay: String(data.barangay || ''),
            city: String(data.city || ''),
            province: String(data.province || ''),
            landmark: String(data.landmark || ''),
            fullAddress: String(data.fullAddress || ''),
          };
        });
        setAddresses(nextAddresses);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, addressesPath);
      }
    );

    const myRecipesPath = 'recipes';
    const unsubMyRecipes = onSnapshot(
      query(collection(db, 'recipes'), where('userId', '==', firebaseUser.uid)),
      (snap) => {
        const nextMyRecipes: SubmittedRecipeRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            const rawCat = String(data.category || 'quick-and-easy');
            const validCategory: CommunityRecipeCategory =
              rawCat === 'everyday-ulam' || rawCat === 'handaan-specials'
                ? rawCat
                : 'quick-and-easy';
            const rawStatus = String(data.status || 'pending');
            const validStatus: RecipeSubmissionStatus =
              rawStatus === 'approved' || rawStatus === 'declined' ? rawStatus : 'pending';
            const createdAtMs =
              typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Date.now();
            const updatedAtMs =
              typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : createdAtMs;
            return {
              recipeId: String(data.recipeId || d.id),
              userId: String(data.userId || firebaseUser.uid),
              authorName: String(data.authorName || 'Pitasan Home Cook'),
              name: String(data.name || ''),
              category: validCategory,
              cookingTime: String(data.cookingTime || '20–25 minutes'),
              servings: String(data.servings || '4 servings'),
              image: String(data.image || '/assets/extracted/dish-ginisang-kangkong.png'),
              ingredients: Array.isArray(data.ingredients)
                ? data.ingredients.map((i) => String(i))
                : [],
              steps: Array.isArray(data.steps) ? data.steps.map((s) => String(s)) : [],
              status: validStatus,
              adminNote: data.adminNote ? String(data.adminNote) : undefined,
              reviewedBy: data.reviewedBy ? String(data.reviewedBy) : undefined,
              createdAtMs,
              updatedAtMs,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setMySubmittedRecipes(nextMyRecipes);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, myRecipesPath);
      }
    );

    return () => {
      unsubCart();
      unsubOrders();
      unsubAddresses();
      unsubMyRecipes();
    };
  }, [authReady, firebaseUser]);

  useEffect(() => {
    if (!authReady) return;
    const reviewsPath = 'reviews';
    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('isPublic', '==', true)),
      (snap) => {
        const nextReviews: ShopperReview[] = snap.docs
          .map((d) => {
            const data = d.data();
            const rawArea = String(data.areaKey || 'quezon-city');
            const validArea: ReviewAreaKey =
              rawArea === 'victoria-tarlac' ||
              rawArea === 'batangas' ||
              rawArea === 'general-luna'
                ? rawArea
                : 'quezon-city';
            const createdAtMs =
              typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Date.now();
            return {
              id: d.id,
              userId: String(data.userId || ''),
              reviewerName: String(data.reviewerName || 'Pitasan Shopper'),
              areaKey: validArea,
              rating: Number(data.rating || 5),
              favoriteItem: String(data.favoriteItem || ''),
              comment: String(data.comment || ''),
              createdAtMs,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setReviews(nextReviews);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, reviewsPath);
      }
    );
    return () => unsubReviews();
  }, [authReady]);

  useEffect(() => {
    if (!authReady) return;

    const unsubCatalog = onSnapshot(
      query(collection(db, 'catalogItems'), where('isPublic', '==', true)),
      (snap) => {
        const nextItems: CatalogItemRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const rawSection = String(data.section || 'veggie');
          const validSection: CatalogSection =
            rawSection === 'best-seller' ||
            rawSection === 'fruit' ||
            rawSection === 'weekly-deal' ||
            rawSection === 'healthy-pick'
              ? rawSection
              : 'veggie';
          const rawCategory = String(data.category || 'veggie');
          const validCategory: 'veggie' | 'fruit' | 'wholesome' =
            rawCategory === 'fruit' || rawCategory === 'wholesome' ? rawCategory : 'veggie';

          return {
            itemId: String(data.itemId || d.id),
            section: validSection,
            name: String(data.name || ''),
            displayLabel: String(data.displayLabel || data.name || ''),
            price: Number(data.price || 0),
            originalPrice:
              data.originalPrice !== undefined ? Number(data.originalPrice) : undefined,
            badge: data.badge ? String(data.badge) : undefined,
            unit: String(data.unit || 'per pack'),
            category: validCategory,
            description: String(data.description || ''),
            image: String(data.image || '/assets/extracted/veg-talong.png'),
            locations: Array.isArray(data.locations)
              ? data.locations.map((l) => String(l))
              : [],
            isCustom: Boolean(data.isCustom),
            isDeleted: Boolean(data.isDeleted),
            isPublic: Boolean(data.isPublic),
            updatedBy: String(data.updatedBy || ''),
            updatedAtMs:
              typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
          };
        });
        setCatalogItems(nextItems);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'catalogItems');
      }
    );

    const unsubSettings = onSnapshot(
      query(collection(db, 'siteSettings'), where('isPublic', '==', true)),
      (snap) => {
        const heroDoc = snap.docs.find((d) => d.id === 'hero' || d.data().settingId === 'hero');
        if (!heroDoc) {
          setHeroSetting(null);
          return;
        }
        const data = heroDoc.data();
        setHeroSetting({
          settingId: String(data.settingId || heroDoc.id),
          heroTitle: String(data.heroTitle || ''),
          heroSubtitle: String(data.heroSubtitle || ''),
          heroCtaLabel: String(data.heroCtaLabel || ''),
          heroImage: String(data.heroImage || ''),
          isPublic: Boolean(data.isPublic),
          updatedBy: String(data.updatedBy || ''),
          updatedAtMs:
            typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0,
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'siteSettings');
      }
    );

    const unsubApprovedRecipes = onSnapshot(
      query(collection(db, 'recipes'), where('status', '==', 'approved')),
      (snap) => {
        const nextApproved: SubmittedRecipeRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            const rawCat = String(data.category || 'quick-and-easy');
            const validCategory: CommunityRecipeCategory =
              rawCat === 'everyday-ulam' || rawCat === 'handaan-specials'
                ? rawCat
                : 'quick-and-easy';
            const createdAtMs =
              typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0;
            const updatedAtMs =
              typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : createdAtMs;
            return {
              recipeId: String(data.recipeId || d.id),
              userId: String(data.userId || ''),
              authorName: String(data.authorName || 'Pitasan Home Cook'),
              name: String(data.name || ''),
              category: validCategory,
              cookingTime: String(data.cookingTime || '20–25 minutes'),
              servings: String(data.servings || '4 servings'),
              image: String(data.image || '/assets/extracted/dish-ginisang-kangkong.png'),
              ingredients: Array.isArray(data.ingredients)
                ? data.ingredients.map((i) => String(i))
                : [],
              steps: Array.isArray(data.steps) ? data.steps.map((s) => String(s)) : [],
              status: 'approved' as RecipeSubmissionStatus,
              adminNote: data.adminNote ? String(data.adminNote) : undefined,
              reviewedBy: data.reviewedBy ? String(data.reviewedBy) : undefined,
              createdAtMs,
              updatedAtMs,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setApprovedRecipes(nextApproved);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'recipes');
      }
    );

    return () => {
      unsubCatalog();
      unsubSettings();
      unsubApprovedRecipes();
    };
  }, [authReady]);

  const requireAuth = (actionLabel: string, action: (actor: AuthActor) => void) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      if (accountStatus === 'suspended' && actionLabel !== 'access your account') {
        setModal({
          type: 'info',
          title: 'Account Suspended',
          body: 'Your viewer account has been temporarily suspended by an administrator. You can still browse Pitasan, or contact support for assistance.',
        });
        return;
      }
      action({ uid: fbUid, isLocal: false });
      return;
    }
    if (simpleUser?.uid) {
      action({ uid: simpleUser.uid, isLocal: true });
      return;
    }
    pendingActionRef.current = action;
    setLoginPrompt({ open: true, actionLabel });
  };

  const requireGoogleAuth = (actionLabel: string) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      if (accountStatus === 'suspended') {
        setModal({
          type: 'info',
          title: 'Account Suspended',
          body: 'Your viewer account has been temporarily suspended by an administrator. You can still browse Pitasan, or contact support for assistance.',
        });
      }
      return;
    }
    pendingActionRef.current = null;
    setLoginPrompt({ open: true, actionLabel });
  };

  const filteredProducts = searchQuery.trim()
    ? mergedCatalog.bestSellers.filter(
        (p) =>
          p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.displayLabel.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.description.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : mergedCatalog.bestSellers;

  const getQtyValue = (id: string) => {
    const raw = quantities[id];
    const parsed = parseInt(raw || '', 10);
    return Number.isNaN(parsed) || parsed < 1 ? 0 : parsed;
  };

  const handleAdjustQty = (id: string, delta: number) => {
    requireAuth('select item quantities', () => {
      const current = getQtyValue(id);
      const next = Math.max(0, current + delta);
      setQuantities((prev) => ({ ...prev, [id]: String(next) }));
    });
  };

  const handleQtyInput = (id: string, value: string) => {
    requireAuth('select item quantities', () => {
      const clean = value.replace(/[^0-9]/g, '');
      const normalized = clean.length > 1 ? String(parseInt(clean, 10)) : clean;
      setQuantities((prev) => ({ ...prev, [id]: normalized }));
    });
  };

  const handleQtyBlur = (id: string) => {
    setQuantities((prev) => {
      const raw = prev[id];
      if (raw === undefined || raw === '') {
        return { ...prev, [id]: '0' };
      }
      return prev;
    });
  };

  const handleAddToCart = (product: Product, explicitQty?: number) => {
    requireAuth(`add ${product.displayLabel} to your basket`, async (actor) => {
      const qtyToAdd = explicitQty ?? (getQtyValue(product.id) || 1);
      const existing = cart.find((i) => i.product.id === product.id);
      const nextQty = (existing?.quantity || 0) + qtyToAdd;
      if (actor.isLocal) {
        setCart(upsertLocalCartItem(actor.uid, product, nextQty));
      } else {
        await upsertCartItem(actor.uid, product, nextQty);
      }
      setJustAddedId(product.id);
      setTimeout(() => {
        setJustAddedId((curr) => (curr === product.id ? null : curr));
      }, 1000);
    });
  };

  const handleAddMultipleToCart = (
    itemsToAdd: { product: Product; quantity: number }[],
    openCartAfter = false
  ) => {
    const validItems = itemsToAdd.filter((entry) => entry.quantity > 0);
    if (validItems.length === 0) return;

    requireAuth(`add ${validItems.length} ingredient${validItems.length === 1 ? '' : 's'} to your basket`, async (actor) => {
      if (actor.isLocal) {
        let updatedCart = cart;
        for (const { product, quantity } of validItems) {
          const existing = updatedCart.find((i) => i.product.id === product.id);
          const nextQty = (existing?.quantity || 0) + quantity;
          updatedCart = upsertLocalCartItem(actor.uid, product, nextQty);
        }
        setCart(updatedCart);
      } else {
        await Promise.all(
          validItems.map(({ product, quantity }) => {
            const existing = cart.find((i) => i.product.id === product.id);
            const nextQty = (existing?.quantity || 0) + quantity;
            return upsertCartItem(actor.uid, product, nextQty);
          })
        );
      }
      if (openCartAfter) {
        setModal(null);
        setIsCartOpen(true);
      }
    });
  };

  const handleUpdateCartQty = async (productId: string, delta: number) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    const target = cart.find((item) => item.product.id === productId);
    if (!target) return;
    const nextQty = target.quantity + delta;
    if (fbUid) {
      if (nextQty <= 0) {
        await deleteCartItem(fbUid, productId);
      } else {
        await upsertCartItem(fbUid, target.product, nextQty);
      }
      return;
    }
    if (simpleUser) {
      if (nextQty <= 0) {
        setCart(deleteLocalCartItem(simpleUser.uid, productId));
      } else {
        setCart(upsertLocalCartItem(simpleUser.uid, target.product, nextQty));
      }
    }
  };

  const handleRemoveCartItem = async (productId: string) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      await deleteCartItem(fbUid, productId);
      return;
    }
    if (simpleUser) {
      setCart(deleteLocalCartItem(simpleUser.uid, productId));
    }
  };

  const handlePlaceOrder = async (details: OrderCheckoutDetails) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (cart.length === 0) return;
    if (fbUid) {
      await placeOrderInFirestore(fbUid, cart, details);
      return;
    }
    if (simpleUser) {
      const result = placeLocalOrder(simpleUser.uid, cart, details);
      setOrders(result.orders);
      setCart(result.cart);
    }
  };

  const handleSaveAddress = async (input: SaveAddressInput): Promise<string> => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      return saveUserAddress(fbUid, input);
    }
    if (simpleUser) {
      const result = addLocalAddress(simpleUser.uid, input);
      setAddresses(result.addresses);
      return result.addressId;
    }
    throw new Error('Please log in first to save a delivery address.');
  };

  const handleDeleteAddress = async (addressId: string) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      await deleteUserAddress(fbUid, addressId);
      return;
    }
    if (simpleUser) {
      setAddresses(removeLocalAddress(simpleUser.uid, addressId));
    }
  };

  const handleSavePhoneNumber = async (rawPhone: string): Promise<string> => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      const saved = await updateUserPhoneNumber(fbUid, rawPhone);
      setPhoneNumber(saved);
      return saved;
    }
    if (simpleUser) {
      const saved = saveLocalPhoneNumber(simpleUser.uid, rawPhone);
      setPhoneNumber(saved);
      return saved;
    }
    throw new Error('Please log in first to save a contact number.');
  };

  const handleSubmitReview = async (input: SaveReviewInput) => {
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (fbUid) {
      await saveShopperReview(fbUid, input);
      return;
    }
    if (simpleUser) {
      setLocalReviews(addLocalReview(simpleUser.uid, input));
      return;
    }
    throw new Error('Please log in first to submit a review.');
  };

  const handleDeleteReview = async (reviewId: string) => {
    const isLocalRev = localReviews.some((r) => r.id === reviewId);
    if (isLocalRev || isLocalSession) {
      setLocalReviews(removeLocalReview(reviewId));
      return;
    }
    const fbUid = firebaseUser?.uid || auth.currentUser?.uid;
    if (!fbUid) return;
    await deleteShopperReview(reviewId);
  };

  const handleSubmitCommunityRecipe = async (input: SubmitRecipeInput) => {
    const activeFbUser = firebaseUser || auth.currentUser;
    if (!activeFbUser) {
      throw new Error('Please sign in with Google to submit a recipe for admin approval.');
    }
    if (accountStatus === 'suspended') {
      throw new Error('Your viewer account is suspended and cannot submit recipes.');
    }
    const authorName =
      activeFbUser.displayName || activeFbUser.email?.split('@')[0] || 'Pitasan Home Cook';
    await submitCommunityRecipe(activeFbUser.uid, authorName, input);
  };

  const handleDeleteCommunityRecipe = async (recipeId: string) => {
    const activeFbUser = firebaseUser || auth.currentUser;
    if (!activeFbUser) return;
    await deleteCommunityRecipe(recipeId);
  };

  const handleReorderOrder = async (order: OrderSummary) => {
    if (!order.items || order.items.length === 0) return;
    const entries = order.items.map((item, idx) => {
      const matched =
        (item.productId
          ? mergedCatalog.allActiveProducts.find((p) => p.id === item.productId)
          : undefined) ??
        mergedCatalog.allActiveProducts.find(
          (p) =>
            p.name.trim().toLowerCase() === item.name.trim().toLowerCase() ||
            p.displayLabel.trim().toLowerCase() === item.name.trim().toLowerCase()
        );
      const product: Product = matched ?? {
        id: item.productId || `reorder_${idx}_${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        name: item.name,
        displayLabel: item.name,
        price: item.price > 0 ? item.price : 10,
        image: '/assets/extracted/produce-talong.png',
        unit: 'per pack',
        category: 'veggie',
        description: '',
      };
      return {
        product,
        quantity: Math.max(1, item.quantity || 1),
      };
    });
    handleAddMultipleToCart(entries, true);
  };

  const handleSignOut = async () => {
    clearSimpleUser();
    setSimpleUser(null);
    if (firebaseUser || auth.currentUser) {
      await signOutUser();
    }
    setCart([]);
    setOrders([]);
    setAddresses([]);
    setPhoneNumber('');
    setMySubmittedRecipes([]);
  };

  const handleSubscribe = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    const targetEmail = email.trim();
    requireAuth('subscribe to deals and updates', async (actor) => {
      if (actor.isLocal) {
        saveLocalSubscription(actor.uid, targetEmail);
      } else {
        await saveNewsletterSubscription(actor.uid, targetEmail);
      }
      setSubscribed(true);
      setEmail('');
      setTimeout(() => setSubscribed(false), 3500);
    });
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const openShopPage = () => {
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setActivePage('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openRecipesPage = () => {
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setActivePage('recipes');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goHome = () => {
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setActivePage('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openAdminPortal = () => {
    if (typeof window !== 'undefined') {
      window.location.hash = 'admin';
    }
    setActivePage('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (activePage === 'admin') {
    if (firebaseUser && isAdmin) {
      return (
        <AdminDashboard
          currentUser={firebaseUser}
          catalog={mergedCatalog}
          onBackToStore={goHome}
        />
      );
    }
    return (
      <AdminLoginView
        firebaseUser={firebaseUser}
        isCheckingAdmin={isCheckingAdmin}
        isAdmin={isAdmin}
        onBackToStore={goHome}
      />
    );
  }

  const isMintSubpage = activePage === 'shop' || activePage === 'recipes';

  return (
    <div id="top" className={`min-h-screen ${isMintSubpage ? 'bg-[#dff6d8]' : 'bg-[#f1fded]'} text-[#1d4009] flex flex-col`}>
      {firebaseUser && accountStatus === 'suspended' && (
        <div className="bg-[#9a6310] text-white text-center text-xs sm:text-[13px] font-semibold px-4 py-2">
          Your viewer account is currently suspended. Browsing remains available, while checkout and reviews are paused.
        </div>
      )}
      {/* Top Navigation Bar */}
      <header
        className={`w-full sticky top-0 z-40 transition-colors duration-200 ${
          isScrolled
            ? 'bg-transparent'
            : isMintSubpage
            ? 'bg-[#dff6d8]'
            : 'bg-[#f1fded]'
        }`}
      >
        {/* Mobile Calm Header (< 768px only) */}
        <div className="md:hidden max-w-[640px] mx-auto px-4 pt-3 pb-2 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <input
                type="text"
                value={searchQuery}
                placeholder="Search fresh groceries..."
                onFocus={(e) => {
                  if (!user && !auth.currentUser) {
                    e.currentTarget.blur();
                    requireAuth('search fresh groceries', () => {});
                  }
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search fresh groceries"
                className={`w-full h-[38px] rounded-full border-[1.5px] border-[#1d4009] ${
                  isScrolled
                    ? isMintSubpage
                      ? 'bg-[#dff6d8]/75 backdrop-blur-xs'
                      : 'bg-[#f1fded]/75 backdrop-blur-xs'
                    : isMintSubpage
                    ? 'bg-[#dff6d8]'
                    : 'bg-[#f1fded]'
                } pl-3.5 pr-9 text-[13px] text-[#1d4009] placeholder:text-[#557044] focus:outline-none focus:ring-2 focus:ring-[#66b022]/40 transition-colors`}
              />
              <button
                type="button"
                onClick={() => requireAuth('search fresh groceries', () => {})}
                aria-label="Search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#111] hover:text-[#66b022] cursor-pointer"
              >
                <Search className="w-[17px] h-[17px]" strokeWidth={2.2} />
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-[#1d4009]">
              <button
                type="button"
                onClick={() => requireAuth('access your account', () => setModal({ type: 'account' }))}
                aria-label="Account"
                className="relative p-1 hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="7.5" r="4.2" />
                  <path d="M4 20.5c0-4.2 3.6-6.8 8-6.8s8 2.6 8 6.8v.5H4v-.5z" />
                </svg>
                {user && (
                  <span className="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#66b022] border border-[#f1fded]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => requireAuth('open your shopping basket', () => setIsCartOpen(true))}
                aria-label="Open cart"
                className="relative p-1 hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg width="23" height="21" viewBox="0 0 26 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1.5 2.5h3.2l2.4 11.2a1.6 1.6 0 0 0 1.6 1.3h10.8a1.6 1.6 0 0 0 1.6-1.2L23 6.5H6.2" />
                  <circle cx="9.8" cy="19.8" r="1.7" fill="currentColor" stroke="none" />
                  <circle cx="18.8" cy="19.8" r="1.7" fill="currentColor" stroke="none" />
                </svg>
                {totalCartItems > 0 && (
                  <span className="absolute -top-0.5 -right-1 min-w-[16px] h-[16px] px-0.5 rounded-full bg-[#ffcd03] text-[#1d4009] text-[9px] font-extrabold flex items-center justify-center border border-[#1d4009]">
                    {totalCartItems}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => requireAuth('view harvest alerts', () => setModal({ type: 'notifications' }))}
                aria-label="Notifications"
                className="relative p-1 hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg width="21" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2.2a1.5 1.5 0 0 0-1.5 1.5v.55A6.2 6.2 0 0 0 5.8 10.3v4.4L4.1 17a1 1 0 0 0 .8 1.6h14.2a1 1 0 0 0 .8-1.6l-1.7-2.3v-4.4a6.2 6.2 0 0 0-4.7-6.05V3.7A1.5 1.5 0 0 0 12 2.2z" />
                  <path d="M9.6 19.6a2.5 2.5 0 0 0 4.8 0H9.6z" />
                </svg>
                {orders.length > 0 && (
                  <span className="absolute -top-0.5 -right-1 min-w-[16px] h-[16px] px-0.5 rounded-full bg-[#ffcd03] text-[#1d4009] text-[9px] font-extrabold flex items-center justify-center border border-[#1d4009]">
                    {orders.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                goHome();
              }}
              className="shrink-0 flex items-center"
              aria-label="Pitasan Home"
            >
              <img
                src="/assets/extracted/logo-header.png"
                alt="Pitasan"
                className="w-[46px] h-[46px] object-contain"
              />
            </a>

            <nav className="flex items-center gap-4 sm:gap-5 text-[13px] sm:text-[15px] font-medium text-[#1d4009]">
              <button onClick={goHome} className="hover:text-[#66b022] transition-colors cursor-pointer">
                Home
              </button>
              <button onClick={openShopPage} className="hover:text-[#66b022] transition-colors cursor-pointer">
                Shop
              </button>
              <button
                onClick={() =>
                  setModal({
                    type: 'info',
                    title: 'Contact Us',
                    body: 'Questions about your harvest order or delivery? Call or text our farmer-partner hotline, or message us on Facebook anytime.',
                  })
                }
                className="hover:text-[#66b022] transition-colors cursor-pointer"
              >
                Contact
              </button>
              <button
                onClick={() => setIsAboutOpen(true)}
                className="hover:text-[#66b022] transition-colors cursor-pointer whitespace-nowrap"
              >
                About Us
              </button>
            </nav>
          </div>
        </div>

        {/* Tablet (md: minimized) & Desktop (lg: full size) Header */}
        <div className="hidden md:flex max-w-[1366px] mx-auto md:h-[72px] lg:h-[97px] md:px-6 lg:px-[50px] items-center justify-between gap-3 lg:gap-4">
          {/* Logo */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              goHome();
            }}
            className="shrink-0 flex items-center"
            aria-label="Pitasan Home"
          >
            <img
              src="/assets/extracted/logo-header.png"
              alt="Pitasan"
              className="md:w-[52px] md:h-[52px] lg:w-[78px] lg:h-[77px] object-contain"
            />
          </a>

          {/* Search Input + Nav + Icons */}
          <div className="flex flex-1 flex-nowrap items-center justify-end gap-0">
            {/* Search Pill */}
            <div className="relative md:w-[190px] md:mr-4 lg:w-[308px] lg:mr-[38px]">
              <input
                type="text"
                value={searchQuery}
                onFocus={(e) => {
                  if (!user && !auth.currentUser) {
                    e.currentTarget.blur();
                    requireAuth('search fresh groceries', () => {
                      if (activePage === 'home') scrollToSection('best-sellers');
                    });
                  }
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search fresh groceries"
                className={`w-full md:h-[36px] lg:h-[44px] rounded-full border-[1.5px] border-[#1d4009] ${
                  isScrolled
                    ? isMintSubpage
                      ? 'bg-[#dff6d8]/75 backdrop-blur-xs'
                      : 'bg-[#f1fded]/75 backdrop-blur-xs'
                    : isMintSubpage
                    ? 'bg-[#dff6d8]'
                    : 'bg-[#f1fded]'
                } md:pl-3.5 md:pr-9 lg:pl-5 lg:pr-11 md:text-[13px] lg:text-[15px] text-[#1d4009] focus:outline-none focus:ring-2 focus:ring-[#66b022]/40 transition-colors`}
              />
              <button
                type="button"
                onClick={() =>
                  requireAuth('search fresh groceries', () => {
                    if (activePage === 'home') scrollToSection('best-sellers');
                  })
                }
                aria-label="Search"
                className="absolute md:right-2.5 lg:right-3.5 top-1/2 -translate-y-1/2 text-[#111] hover:text-[#66b022] cursor-pointer"
              >
                <Search className="md:w-[17px] md:h-[17px] lg:w-[21px] lg:h-[21px]" strokeWidth={2.2} />
              </button>
            </div>

            {/* Navigation Links */}
            <nav className="flex items-center md:gap-4 lg:gap-[28px] md:text-[14px] lg:text-[18px] text-[#1d4009] font-normal tracking-[-0.01em] md:mr-4 lg:mr-[46px]">
              <button
                onClick={goHome}
                className="hover:text-[#66b022] transition-colors cursor-pointer"
              >
                Home
              </button>
              <button
                onClick={openShopPage}
                className="hover:text-[#66b022] transition-colors cursor-pointer"
              >
                Shop
              </button>
              <button
                onClick={() => {
                  if (activePage !== 'home') {
                    setActivePage('home');
                    setTimeout(() => scrollToSection('footer'), 50);
                  } else {
                    scrollToSection('footer');
                  }
                }}
                className="hover:text-[#66b022] transition-colors cursor-pointer"
              >
                Contact
              </button>
              <button
                onClick={() => setIsAboutOpen(true)}
                className="hover:text-[#66b022] transition-colors cursor-pointer whitespace-nowrap"
              >
                About Us
              </button>
            </nav>

            {/* Utility Icons */}
            <div className="flex items-center md:gap-3.5 lg:gap-[22px] text-[#1d4009] shrink-0">
              {/* User Account Icon */}
              <button
                onClick={() => requireAuth('access your account', () => setModal({ type: 'account' }))}
                aria-label="Account"
                className="relative hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg className="md:w-[23px] md:h-[23px] lg:w-[31px] lg:h-[31px]" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="7.5" r="4.2" />
                  <path d="M4 20.5c0-4.2 3.6-6.8 8-6.8s8 2.6 8 6.8v.5H4v-.5z" />
                </svg>
                {user && (
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#66b022] border-2 border-[#f1fded]" />
                )}
              </button>

              {/* Shopping Cart Icon */}
              <button
                onClick={() => requireAuth('open your shopping basket', () => setIsCartOpen(true))}
                aria-label="Open cart"
                className="relative hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg className="md:w-[25px] md:h-[23px] lg:w-[34px] lg:h-[31px]" viewBox="0 0 26 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1.5 2.5h3.2l2.4 11.2a1.6 1.6 0 0 0 1.6 1.3h10.8a1.6 1.6 0 0 0 1.6-1.2L23 6.5H6.2" />
                  <circle cx="9.8" cy="19.8" r="1.7" fill="currentColor" stroke="none" />
                  <circle cx="18.8" cy="19.8" r="1.7" fill="currentColor" stroke="none" />
                </svg>
                {totalCartItems > 0 && (
                  <span className="absolute -top-1.5 -right-2 md:min-w-[16px] md:h-[16px] md:text-[9px] lg:min-w-[19px] lg:h-[19px] lg:text-[11px] px-1 rounded-full bg-[#ffcd03] text-[#1d4009] font-extrabold flex items-center justify-center border border-[#1d4009]">
                    {totalCartItems}
                  </span>
                )}
              </button>

              {/* Notification Bell Icon */}
              <button
                onClick={() => requireAuth('view harvest alerts', () => setModal({ type: 'notifications' }))}
                aria-label="Notifications"
                className="relative hover:opacity-75 transition-opacity cursor-pointer"
              >
                <svg className="md:w-[22px] md:h-[23px] lg:w-[30px] lg:h-[31px]" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2.2a1.5 1.5 0 0 0-1.5 1.5v.55A6.2 6.2 0 0 0 5.8 10.3v4.4L4.1 17a1 1 0 0 0 .8 1.6h14.2a1 1 0 0 0 .8-1.6l-1.7-2.3v-4.4a6.2 6.2 0 0 0-4.7-6.05V3.7A1.5 1.5 0 0 0 12 2.2z" />
                  <path d="M9.6 19.6a2.5 2.5 0 0 0 4.8 0H9.6z" />
                </svg>
                {orders.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 md:min-w-[16px] md:h-[16px] md:text-[9px] lg:min-w-[19px] lg:h-[19px] lg:text-[11px] px-1 rounded-full bg-[#ffcd03] text-[#1d4009] font-extrabold flex items-center justify-center border border-[#1d4009]">
                    {orders.length}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activePage === 'shop' ? (
          <ShopView
            catalog={mergedCatalog}
            quantities={quantities}
            justAddedId={justAddedId}
            searchQuery={searchQuery}
            savedAddresses={addresses}
            isAuthenticated={Boolean(user || auth.currentUser)}
            onPromptLoginForAddress={() =>
              requireAuth('add a delivery address to your profile', () => {})
            }
            onSaveAddress={handleSaveAddress}
            onAdjustQty={handleAdjustQty}
            onQtyInput={handleQtyInput}
            onQtyBlur={handleQtyBlur}
            onQtyFocusCheck={() => {
              if (!user && !auth.currentUser) {
                requireAuth('select item quantities', () => {});
                return false;
              }
              return true;
            }}
            onAddToCart={handleAddToCart}
          />
        ) : activePage === 'recipes' ? (
          <RecipesView
            searchQuery={searchQuery}
            approvedCommunityRecipes={approvedRecipes}
            mySubmittedRecipes={firebaseUser ? mySubmittedRecipes : []}
            canSubmitRecipe={Boolean(firebaseUser || auth.currentUser)}
            onClearSearch={() => setSearchQuery('')}
            onSelectRecipe={(recipe) => setModal({ type: 'recipe', recipe })}
            onSubmitRecipe={handleSubmitCommunityRecipe}
            onDeleteOwnRecipe={handleDeleteCommunityRecipe}
            onRequireGoogleAuth={requireGoogleAuth}
          />
        ) : (
          <>
          <MobileHomeView
            products={filteredProducts}
            recipes={RECIPES}
            heroSettings={mergedCatalog.heroSettings}
            quantities={quantities}
            justAddedId={justAddedId}
            searchQuery={searchQuery}
            subscribed={subscribed}
            onAdjustQty={handleAdjustQty}
            onAddToCart={handleAddToCart}
            onOpenShop={openShopPage}
            onOpenDeals={() => requireAuth('shop weekly deals', () => setModal({ type: 'deals' }))}
            onOpenHealthy={() => requireAuth('explore healthy picks', () => setModal({ type: 'healthy' }))}
            onOpenRecipesPage={() => requireAuth('view fresh recipes', openRecipesPage)}
            onSelectRecipe={(recipe) =>
              requireAuth(`view the ${recipe.name} recipe`, () => setModal({ type: 'recipe', recipe }))
            }
            onSubscribe={(targetEmail) => {
              if (!targetEmail.trim()) return;
              requireAuth('subscribe to deals and updates', async (actor) => {
                if (actor.isLocal) {
                  saveLocalSubscription(actor.uid, targetEmail.trim());
                } else {
                  await saveNewsletterSubscription(actor.uid, targetEmail.trim());
                }
                setSubscribed(true);
                setTimeout(() => setSubscribed(false), 3500);
              });
            }}
            onOpenFaq={() => setIsFaqOpen(true)}
            onOpenShipping={() => setIsShippingOpen(true)}
            onOpenPrivacy={() => setIsPrivacyOpen(true)}
            onOpenReviews={() => setIsReviewsOpen(true)}
            onOpenAdmin={isAdmin ? openAdminPortal : undefined}
            onClearSearch={() => setSearchQuery('')}
          />

          <div className="hidden md:block">
        {/* Hero Banner (Full-bleed edge-to-edge on full screen) */}
        <section className="w-full bg-[#c4ddbf] overflow-hidden relative md:h-[360px] lg:h-[566px]">
          <img
            src="/assets/extracted/hero-backdrop.png"
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none select-none"
          />

          <div className="w-full h-full relative">
            {/* Animated Thrown Paper Bag with Fruits & Vegetables (intact, bottom-anchored) */}
            <motion.img
              src={mergedCatalog.heroSettings.heroImage}
              alt="Fresh groceries overflowing from a Pitasan paper bag"
              initial={{ x: 220, y: 180, rotate: 16, scale: 0.86, opacity: 0 }}
              animate={{
                x: [220, -10, 3, 0],
                y: [180, 10, 2, 0],
                rotate: [16, -2.2, 0.8, 0],
                scale: [0.86, 1.02, 0.995, 1],
                opacity: [0, 1, 1, 1],
              }}
              transition={{
                duration: 0.95,
                times: [0, 0.56, 0.82, 1],
                ease: [0.22, 1, 0.36, 1],
              }}
              style={{ transformOrigin: '65% 100%', aspectRatio: '573 / 538' }}
              className="absolute md:right-[2%] lg:right-[clamp(48px,4.5vw,110px)] bottom-0 md:h-[92%] lg:h-[95.05%] object-contain pointer-events-none select-none z-[5]"
            />

            <div className="relative z-10 h-full block md:pl-8 md:pt-[58px] lg:pl-[clamp(60px,5.5vw,120px)] lg:pt-[110px] md:max-w-[420px] lg:max-w-[680px]">
              <h1 className="md:text-[46px] lg:text-[76px] leading-[0.94] font-extrabold text-[#1d4009] tracking-[-0.03em] whitespace-pre-line">
                {mergedCatalog.heroSettings.heroTitle}
              </h1>
              <p className="md:mt-[12px] lg:mt-[22px] md:text-[15px] lg:text-[20px] text-[#243d18] font-normal tracking-[-0.01em]">
                {mergedCatalog.heroSettings.heroSubtitle}
              </p>
              <div className="md:mt-[16px] lg:mt-[26px]">
                <button
                  onClick={openShopPage}
                  className="inline-flex items-center md:gap-2.5 lg:gap-[14px] bg-[#66b022] hover:bg-[#599c1d] text-white md:text-[14px] lg:text-[17px] font-medium md:pl-4 md:pr-3.5 md:h-[42px] lg:pl-[24px] lg:pr-[20px] lg:h-[56px] rounded-full transition-colors cursor-pointer"
                >
                  <span>{mergedCatalog.heroSettings.heroCtaLabel}</span>
                  <svg className="md:w-[32px] md:h-[15px] lg:w-[46px] lg:h-[20px]" viewBox="0 0 46 20" fill="none">
                    <line x1="2" y1="10" x2="38" y2="10" stroke="white" strokeWidth="2.8" strokeLinecap="round" />
                    <path d="M31 3.5L42.5 10L31 16.5V3.5Z" fill="white" />
                  </svg>
                </button>
              </div>
              <div className="md:mt-[12px] lg:mt-[16px] md:pl-1 lg:pl-[26px] flex items-center md:gap-5 lg:gap-[28px] md:text-[13px] lg:text-[15px] text-[#243d18]">
                <span className="inline-flex items-center gap-1.5 lg:gap-2">
                  <svg className="md:w-[15px] md:h-[15px] lg:w-[19px] lg:h-[19px] text-[#1d4009]" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 22v-9m0 0c0-4.5 3.5-8 8-8 0 4.5-3.5 8-8 8zm0 0c0-3.5-3-6.5-7-6.5 0 3.5 3 6.5 7 6.5z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                  </svg>
                  <span>Fresh</span>
                </span>
                <span className="inline-flex items-center gap-1.5 lg:gap-2">
                  <svg className="md:w-[15px] md:h-[15px] lg:w-[19px] lg:h-[19px] text-[#1d4009]" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>Great Prices</span>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Yellow Feature Pill Bar 1 */}
        <section className="md:px-6 lg:px-0 md:mt-[14px] lg:mt-[19px]">
          <div className="max-w-[1224px] mx-auto bg-[#ffcd03] md:rounded-[18px] lg:rounded-[24px] grid grid-cols-3 items-center md:h-[64px] lg:h-[92px]">
            <button
              onClick={() => requireAuth('browse veggie goodness', () => scrollToSection('best-sellers'))}
              className="border-r-[2px] lg:border-r-[2.5px] border-[#8f760d]/70 md:h-[44px] lg:h-[62px] flex items-center justify-center md:gap-2 lg:gap-[14px] hover:opacity-85 transition-opacity cursor-pointer"
            >
              <img src="/assets/extracted/icon-veggie.png" alt="" className="md:h-[36px] lg:h-[58px] w-auto object-contain" />
              <span className="font-serif-display font-bold md:text-[15px] lg:text-[24px] text-[#111]">
                Veggie Goodness
              </span>
            </button>
            <button
              onClick={() => requireAuth('browse fruity freshness', () => scrollToSection('best-sellers'))}
              className="border-r-[2px] lg:border-r-[2.5px] border-[#8f760d]/70 md:h-[44px] lg:h-[62px] flex items-center justify-center md:gap-2 lg:gap-[14px] hover:opacity-85 transition-opacity cursor-pointer"
            >
              <img src="/assets/extracted/icon-fruit.png" alt="" className="md:h-[34px] lg:h-[54px] w-auto object-contain" />
              <span className="font-serif-display font-bold md:text-[15px] lg:text-[24px] text-[#111]">
                Fruity Freshness
              </span>
            </button>
            <button
              onClick={() => requireAuth('explore wholesome picks', () => setModal({ type: 'healthy' }))}
              className="md:h-[44px] lg:h-[62px] flex items-center justify-center hover:opacity-85 transition-opacity cursor-pointer"
            >
              <span className="font-serif-display font-bold md:text-[15px] lg:text-[24px] text-[#111]">
                Wholesome Picks
              </span>
            </button>
          </div>
        </section>

        {/* BEST SELLERS Section */}
        <section id="best-sellers" className="scroll-mt-[116px] md:scroll-mt-[84px] lg:scroll-mt-[112px] md:px-6 lg:px-0 md:mt-[22px] lg:mt-[28px]">
          <div className="max-w-[1266px] mx-auto">
            {/* Ornament Title */}
            <div className="flex items-center justify-center md:gap-3 lg:gap-[20px]">
              <img
                src="/assets/extracted/ornament-left.png"
                alt=""
                className="md:h-[16px] lg:h-[25px] w-auto object-contain"
              />
              <h2 className="font-serif-display font-bold md:text-[20px] lg:text-[28px] tracking-[0.26em] text-[#3b4f33] uppercase whitespace-nowrap">
                BEST SELLERS
              </h2>
              <img
                src="/assets/extracted/ornament-right.png"
                alt=""
                className="md:h-[16px] lg:h-[25px] w-auto object-contain"
              />
            </div>

            {searchQuery.trim() && (
              <div className="mt-3 text-center text-sm text-[#3b4f33]">
                Showing results for <span className="font-bold">"{searchQuery}"</span>{' '}
                <button
                  onClick={() => setSearchQuery('')}
                  className="underline font-semibold text-[#1d4009] ml-1 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Product Cards Row (5 across on both Tablet and Desktop) */}
            <div className="md:mt-[20px] lg:mt-[34px] grid grid-cols-5 md:gap-3 lg:gap-[24px] xl:gap-[49px] justify-items-center">
              {filteredProducts.map((product) => (
                <article
                  key={product.id}
                  className="md:w-full md:max-w-[152px] md:h-[214px] md:rounded-[20px] md:pt-2.5 md:pb-3 md:px-2 lg:w-[214px] lg:max-w-none lg:h-[294px] bg-[#bce09b] lg:rounded-[28px] flex flex-col items-center lg:pt-[14px] lg:pb-[18px] lg:px-[14px]"
                >
                  <div className="md:w-full md:h-[72px] lg:w-[180px] lg:h-[112px] flex items-center justify-center overflow-hidden">
                    <img
                      src={product.image}
                      alt={product.displayLabel}
                      referrerPolicy="no-referrer"
                      className="md:w-[100px] md:h-[68px] lg:w-[172px] lg:h-[106px] object-contain pointer-events-none select-none"
                    />
                  </div>

                  <h3 className="md:mt-1 lg:mt-[8px] md:text-[12px] lg:text-[15px] font-bold text-[#111] leading-tight text-center">
                    {product.displayLabel}
                  </h3>
                  <div className="mt-[2px] flex items-baseline justify-center text-[#111] leading-none">
                    <span className="md:text-[14px] lg:text-[18px] font-black">₱</span>
                    <span className="md:text-[13px] lg:text-[16px] font-bold">
                      {product.price > 0 && product.price < 10
                        ? ` ${product.price.toFixed(2)}`
                        : product.price.toFixed(2)}
                    </span>
                  </div>

                  {/* Quantity Controls */}
                  <div className="md:mt-2 lg:mt-[12px] flex items-center justify-center md:gap-2 lg:gap-[15px]">
                    <button
                      type="button"
                      onClick={() => handleAdjustQty(product.id, -1)}
                      aria-label={`Decrease ${product.displayLabel} quantity`}
                      className="md:w-[22px] md:h-[22px] lg:w-[30px] lg:h-[30px] rounded-full bg-[#5fa818] hover:bg-[#4e8e12] text-white flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <svg className="md:w-[11px] md:h-[11px] lg:w-[15px] lg:h-[15px]" viewBox="0 0 16 16" fill="none">
                        <path d="M3 8H13" stroke="white" strokeWidth="3.3" strokeLinecap="round" />
                      </svg>
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`${product.displayLabel} quantity`}
                      value={quantities[product.id] ?? '0'}
                      placeholder="0"
                      onFocus={(e) => {
                        if (!user && !auth.currentUser) {
                          e.currentTarget.blur();
                          requireAuth('select item quantities', () => {});
                        }
                      }}
                      onBlur={() => handleQtyBlur(product.id)}
                      onChange={(e) => handleQtyInput(product.id, e.target.value)}
                      className="md:w-[36px] md:h-[22px] md:text-[11px] lg:w-[50px] lg:h-[28px] bg-[#fefefe] rounded-[7px] shadow-[0_2px_2px_rgba(0,0,0,0.45)] text-center lg:text-[14px] font-bold text-[#1d4009] focus:outline-none focus:ring-2 focus:ring-[#1d4009]/40"
                    />
                    <button
                      type="button"
                      onClick={() => handleAdjustQty(product.id, 1)}
                      aria-label={`Increase ${product.displayLabel} quantity`}
                      className="md:w-[22px] md:h-[22px] lg:w-[30px] lg:h-[30px] rounded-full bg-[#5fa818] hover:bg-[#4e8e12] text-white flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <svg className="md:w-[11px] md:h-[11px] lg:w-[15px] lg:h-[15px]" viewBox="0 0 16 16" fill="none">
                        <path d="M8 2.5V13.5M2.5 8H13.5" stroke="white" strokeWidth="3.3" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>

                  {/* Add to Cart Button */}
                  <button
                    type="button"
                    onClick={() => handleAddToCart(product)}
                    className="md:mt-2.5 md:w-full md:h-[26px] md:text-[12px] lg:mt-[14px] lg:w-[154px] lg:h-[33px] bg-[#163e00] hover:bg-[#235c04] text-white font-bold lg:text-[16px] rounded-[9px] transition-colors cursor-pointer"
                  >
                    {justAddedId === product.id ? 'Added!' : 'Add to Cart'}
                  </button>
                </article>
              ))}
            </div>

            {filteredProducts.length === 0 && (
              <div className="py-10 text-center text-[#3b4f33] font-medium">
                No fresh items matched your search.
              </div>
            )}
          </div>
        </section>

        {/* Weekly Deals & Healthy Picks Banners */}
        <section className="md:px-6 lg:px-0 md:mt-[24px] lg:mt-[36px]">
          <div className="max-w-[1221px] mx-auto grid grid-cols-2 md:gap-4 lg:gap-[28px] xl:gap-[104px] justify-items-center">
            {/* Weekly Deals Card */}
            <div className="relative w-full max-w-[559px] md:h-[168px] lg:h-[256px] md:rounded-[20px] lg:rounded-[26px] overflow-hidden">
              <img
                src="/assets/extracted/weekly-deals-bg.png"
                alt="Weekly Deals vegetable basket"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-y-0 left-0 md:pl-4 md:pt-4 lg:pl-[28px] lg:pt-[30px] flex flex-col items-start">
                <div className="font-serif-display font-bold md:text-[22px] lg:text-[36px] leading-[1.08] tracking-[0.04em] text-white">
                  WEEKLY
                </div>
                <div className="font-serif-display font-bold md:text-[22px] lg:text-[36px] leading-[1.08] tracking-[0.04em] text-[#ffcd03]">
                  DEALS
                </div>
                <button
                  onClick={() => requireAuth('shop weekly deals', () => setModal({ type: 'deals' }))}
                  className="md:mt-3 lg:mt-[22px] bg-[#ffcd03] hover:bg-[#f2c300] text-[#1a3c05] font-extrabold md:text-[12px] md:px-3.5 md:h-[34px] lg:text-[17px] lg:px-[22px] lg:h-[54px] rounded-full transition-colors cursor-pointer"
                >
                  SHOP DEALS
                </button>
              </div>
            </div>

            {/* Healthy Picks Card */}
            <div className="relative w-full max-w-[558px] md:h-[168px] lg:h-[256px] md:rounded-[20px] lg:rounded-[26px] overflow-hidden">
              <img
                src="/assets/extracted/healthy-picks-bg.png"
                alt="Healthy Picks fresh ensaladang talong and mango juice"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-y-0 left-0 md:pl-4 md:pt-5 lg:pl-[26px] lg:pt-[46px] flex flex-col items-start">
                <div className="font-serif-display font-bold md:text-[15px] lg:text-[24px] tracking-[0.06em] text-[#1d4009]">
                  HEALTHY PICKS
                </div>
                <div className="md:mt-1 lg:mt-[8px] font-serif-display font-bold md:text-[13px] lg:text-[22px] leading-[1.22] text-[#2f4522]">
                  Good for you,
                  <br />
                  Good for life
                </div>
                <button
                  onClick={() => requireAuth('explore healthy picks', () => setModal({ type: 'healthy' }))}
                  className="md:mt-3 md:ml-3 lg:mt-[16px] lg:ml-[48px] bg-[#ffcd03] hover:bg-[#f2c300] text-[#1a3c05] font-extrabold md:text-[11px] md:px-3 md:h-[32px] lg:text-[17px] lg:px-[20px] lg:h-[48px] rounded-full transition-colors cursor-pointer"
                >
                  EXPLORE NOW
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* LET'S GET COOKING! Section */}
        <section className="md:px-6 lg:px-0 md:mt-[22px] lg:mt-[29px]">
          <div className="max-w-[1219px] mx-auto bg-[#f4e5ca] md:rounded-[22px] lg:rounded-[28px] md:px-4 md:py-4 lg:px-[24px] lg:py-[22px] flex flex-row items-stretch justify-between md:gap-4 lg:gap-[32px]">
            <div className="md:w-[195px] lg:w-[330px] xl:w-[356px] shrink-0 flex flex-col items-start md:pl-1 lg:pl-[4px]">
              <h2 className="font-serif-display font-bold md:text-[15px] lg:text-[23px] tracking-[0.04em] text-[#1d4009] uppercase leading-tight">
                LET'S GET COOKING!
              </h2>
              <p className="md:mt-2 lg:mt-[14px] md:text-[12px] lg:text-[18px] xl:text-[19px] leading-[1.35] text-[#111]">
                Find easy and tasty recipes made with fresh fruits and vegetables
              </p>
              <button
                onClick={() => requireAuth('view fresh recipes', openRecipesPage)}
                className="md:mt-3.5 lg:mt-[28px] md:ml-0 lg:ml-[12px] bg-[#66b022] hover:bg-[#599c1d] text-white font-bold md:text-[11px] lg:text-[15px] tracking-[0.03em] md:px-4 md:h-[32px] lg:px-[28px] lg:h-[44px] rounded-full transition-colors cursor-pointer"
              >
                VIEW RECIPES
              </button>
            </div>

            <div className="flex-1 grid grid-cols-4 md:gap-3 lg:gap-[24px] xl:gap-[34px]">
              {RECIPES.map((recipe) => (
                <button
                  key={recipe.id}
                  type="button"
                  onClick={() => requireAuth(`view the ${recipe.name} recipe`, () => setModal({ type: 'recipe', recipe }))}
                  className="w-full max-w-[172px] mx-0 text-left group cursor-pointer flex flex-col items-start justify-between"
                >
                  <div className="w-full">
                    <img
                      src={recipe.image}
                      alt={recipe.name}
                      className="w-full aspect-[172/149] object-cover md:rounded-[12px] lg:rounded-[16px] group-hover:scale-[1.02] transition-transform"
                    />
                    <div className="md:mt-1.5 lg:mt-[10px] font-serif-display font-bold md:text-[12px] lg:text-[18px] leading-[1.15] text-[#1d4009] md:min-h-[28px] lg:min-h-[42px]">
                      {recipe.name}
                    </div>
                  </div>
                  <div className="md:mt-1 lg:mt-[6px] md:text-[10px] lg:text-[11px] leading-[1.2] text-[#2c4421]">
                    Cooking:
                    <br />
                    {recipe.cookingTime}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Yellow Trust / Guarantee Bar 2 */}
        <section className="md:px-6 lg:px-0 md:mt-[26px] lg:mt-[45px]">
          <div className="max-w-[1225px] mx-auto bg-[#ffcd03] md:rounded-[18px] lg:rounded-[24px] grid grid-cols-3 items-center md:h-[64px] lg:h-[92px]">
            <div className="border-r-[2px] lg:border-r-[2.5px] border-[#8f760d]/70 md:h-[44px] lg:h-[62px] flex items-center justify-center md:gap-2.5 lg:gap-[18px]">
              <img src="/assets/extracted/icon-freshness.png" alt="" className="md:h-[38px] lg:h-[60px] w-auto object-contain" />
              <span className="font-serif-display font-bold md:text-[14px] lg:text-[23px] leading-[1.12] text-[#111]">
                Freshness
                <br />
                Guaranteed
              </span>
            </div>
            <div className="border-r-[2px] lg:border-r-[2.5px] border-[#8f760d]/70 md:h-[44px] lg:h-[62px] flex items-center justify-center md:gap-2.5 lg:gap-[18px]">
              <img src="/assets/extracted/icon-secure.png" alt="" className="md:h-[36px] lg:h-[56px] w-auto object-contain" />
              <span className="font-serif-display font-bold md:text-[14px] lg:text-[23px] leading-[1.12] text-[#111]">
                Secure
                <br />
                Payments
              </span>
            </div>
            <div className="md:h-[44px] lg:h-[62px] flex items-center justify-center md:gap-2.5 lg:gap-[18px]">
              <img src="/assets/extracted/icon-delivery.png" alt="" className="md:h-[34px] lg:h-[54px] w-auto object-contain" />
              <span className="font-serif-display font-bold md:text-[14px] lg:text-[23px] leading-[1.12] text-[#111]">
                Reliable
                <br />
                Delivery
              </span>
            </div>
          </div>
        </section>

        {/* STAY UPDATED Dark Green Newsletter Bar */}
        <section className="md:mt-[20px] lg:mt-[28px] w-full bg-[#1d4009] md:min-h-[92px] lg:min-h-[128px] relative overflow-hidden">
          <div className="max-w-[1366px] mx-auto md:min-h-[92px] lg:min-h-[128px] relative flex flex-row items-center justify-between gap-4 md:pl-[120px] md:pr-6 lg:pl-[246px] lg:pr-[194px]">
            <img
              src="/assets/extracted/stay-updated-leaf.png"
              alt=""
              className="block absolute left-0 bottom-0 md:h-[68px] lg:h-[95px] w-auto pointer-events-none select-none"
            />
            <div className="text-left">
              <h2 className="font-condensed-display font-extrabold md:text-[20px] lg:text-[27px] tracking-[0.02em] text-white uppercase leading-tight">
                STAY UPDATED
              </h2>
              <p className="md:text-[12px] lg:text-[15px] text-white/95 md:mt-0.5 lg:mt-[4px]">
                Get the best deals &amp; healthy tips delivered to your inbox.
              </p>
            </div>

            <div className="flex flex-col items-end shrink-0">
              <form
                onSubmit={handleSubscribe}
                className="flex items-center md:w-[265px] md:h-[38px] lg:w-[362px] lg:h-[48px] bg-[#fbe5ca] md:rounded-[11px] lg:rounded-[14px] overflow-hidden"
              >
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-label="Email address"
                  className="flex-1 min-w-0 h-full bg-transparent md:px-3 lg:px-[16px] text-[#1d4009] md:text-[13px] lg:text-[15px] focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-full md:px-3.5 lg:px-[18px] bg-[#ffcd03] hover:bg-[#f2c300] text-[#1d4009] font-condensed-display font-extrabold md:text-[17px] lg:text-[25px] tracking-[0.03em] md:rounded-l-[11px] lg:rounded-l-[14px] transition-colors cursor-pointer shrink-0"
                >
                  SUBSCRIBE
                </button>
              </form>
              {subscribed && (
                <span className="text-xs font-semibold text-[#ffcd03] mt-1.5">
                  Subscribed! Fresh deals are on their way to your inbox.
                </span>
              )}
            </div>
          </div>
        </section>
          </div>
          </>
        )}
      </main>

      {/* Footer (Tablet & Desktop Home only; mobile uses calm utility dock) */}
      <footer id="footer" className={`w-full ${isMintSubpage ? 'hidden' : 'hidden md:block bg-[#f1fded]'} relative overflow-hidden`}>
        <div className="max-w-[1366px] mx-auto md:pt-5 md:pb-6 md:pl-6 md:pr-[130px] lg:pt-[30px] lg:pb-[32px] lg:pl-[62px] lg:pr-[260px] flex flex-row items-start justify-between gap-6 lg:gap-8 relative">
          <img
            src="/assets/extracted/footer-leaf.png"
            alt=""
            className="block absolute right-0 bottom-0 md:h-[110px] lg:h-[156px] w-auto pointer-events-none select-none"
          />

          {/* Footer Logo */}
          <div className="shrink-0">
            <img
              src="/assets/extracted/logo-footer.png"
              alt="Pitasan"
              className="md:w-[78px] md:h-[76px] lg:w-[115px] lg:h-[111px] object-contain"
            />
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="font-serif-display font-bold md:text-[15px] lg:text-[20px] tracking-[0.04em] text-[#1d4009]">
              Quick Links
            </h3>
            <ul className="md:mt-2 lg:mt-[10px] space-y-[4px] md:text-[13px] lg:text-[16px] text-[#1d4009]">
              <li>
                <button
                  onClick={goHome}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Home
                </button>
              </li>
              <li>
                <button
                  onClick={openShopPage}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Shop
                </button>
              </li>
              <li>
                <button
                  onClick={() => setIsAboutOpen(true)}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  About Us
                </button>
              </li>
              <li>
                <button
                  onClick={() => setIsReviewsOpen(true)}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Reviews
                </button>
              </li>
            </ul>
          </div>

          {/* Customer Service */}
          <div>
            <h3 className="font-serif-display font-bold md:text-[15px] lg:text-[20px] tracking-[0.04em] text-[#1d4009]">
              Customer Service
            </h3>
            <ul className="md:mt-2 lg:mt-[10px] space-y-[4px] md:text-[13px] lg:text-[16px] text-[#1d4009]">
              <li>
                <button
                  onClick={() => setIsFaqOpen(true)}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  FAQs
                </button>
              </li>
              <li>
                <button
                  onClick={() => setIsShippingOpen(true)}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Shipping &amp; Delivery
                </button>
              </li>
              <li>
                <button
                  onClick={() =>
                    requireAuth('view returns & refunds', () =>
                      setModal({
                        type: 'info',
                        title: 'Returns & Refunds',
                        body: 'If any produce arrives damaged or below our freshness guarantee, contact us within 24 hours for an instant replacement or full refund.',
                      })
                    )
                  }
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Returns &amp; Refunds
                </button>
              </li>
              <li>
                <button
                  onClick={() => setIsPrivacyOpen(true)}
                  className="hover:text-[#66b022] transition-colors cursor-pointer"
                >
                  Privacy Policy
                </button>
              </li>
            </ul>
          </div>

          {/* Contact Us */}
          <div>
            <h3 className="font-serif-display font-bold md:text-[15px] lg:text-[20px] tracking-[0.04em] text-[#1d4009]">
              Contact Us
            </h3>
            <ul className="md:mt-2 lg:mt-[10px] space-y-[4px] md:text-[13px] lg:text-[16px] text-[#1d4009]">
              <li>
                <span className="tabular-nums">099****8434</span>
              </li>
              <li>
                <a
                  href="https://www.facebook.com/share/19pPY24vyf/?mibextid=wwXIfr"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 hover:text-[#66b022] transition-colors"
                >
                  <svg
                    className="w-4 h-4 shrink-0"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.78-3.91 1.09 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.89h2.77l-.44 2.91h-2.33V22c4.78-.76 8.44-4.92 8.44-9.94z" />
                  </svg>
                  <span>Facebook</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Dark Green Strip */}
        <div className="w-full h-[16px] bg-[#1d4009]" />
      </footer>

      {/* Interactive Cart Drawer & Modals */}
      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        items={cart}
        savedAddresses={addresses}
        savedPhoneNumber={phoneNumber}
        onSaveAddress={handleSaveAddress}
        onGoToProfileAddresses={() => {
          setIsCartOpen(false);
          setModal({ type: 'account', focusAddresses: true, returnToCart: true });
        }}
        onGoToProfilePhone={() => {
          setIsCartOpen(false);
          setModal({ type: 'account', focusPhone: true, returnToCart: true });
        }}
        onUpdateQty={handleUpdateCartQty}
        onRemoveItem={handleRemoveCartItem}
        onPlaceOrder={handlePlaceOrder}
      />

      <StoreModals
        modal={modal}
        user={user}
        phoneNumber={phoneNumber}
        orders={orders}
        addresses={addresses}
        weeklyDeals={mergedCatalog.weeklyDeals}
        healthyPicks={mergedCatalog.healthyPicks}
        isAdmin={isAdmin}
        onOpenAdmin={openAdminPortal}
        onClose={() => setModal(null)}
        onSelectRecipe={(recipe) => setModal({ type: 'recipe', recipe })}
        onQuickAdd={(product) => {
          handleAddToCart(product, 1);
          setModal(null);
          setIsCartOpen(true);
        }}
        onAddRecipeIngredients={handleAddMultipleToCart}
        onReorderOrder={handleReorderOrder}
        onSavePhoneNumber={handleSavePhoneNumber}
        onSaveAddress={handleSaveAddress}
        onDeleteAddress={handleDeleteAddress}
        onReturnToCart={() => {
          setModal(null);
          setIsCartOpen(true);
        }}
        onTrackOrderInAccount={(orderId) => setModal({ type: 'account', trackOrderId: orderId })}
        onSignOut={handleSignOut}
      />

      <LoginModal
        isOpen={loginPrompt.open}
        actionLabel={loginPrompt.actionLabel}
        onClose={() => {
          pendingActionRef.current = null;
          setLoginPrompt({ open: false });
        }}
        onSuccess={(nextSimpleUser) => {
          setLoginPrompt({ open: false });
          if (nextSimpleUser) {
            setSimpleUser(nextSimpleUser);
            const pending = pendingActionRef.current;
            pendingActionRef.current = null;
            if (pending) {
              pending({ uid: nextSimpleUser.uid, isLocal: true });
            }
            return;
          }
          const nextFbUid = auth.currentUser?.uid;
          const pending = pendingActionRef.current;
          pendingActionRef.current = null;
          if (nextFbUid && pending) {
            pending({ uid: nextFbUid, isLocal: false });
          }
        }}
      />
      <FaqModal isOpen={isFaqOpen} onClose={() => setIsFaqOpen(false)} />
      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
      <ShippingDeliveryModal isOpen={isShippingOpen} onClose={() => setIsShippingOpen(false)} />
      <AboutUsModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
      <ReviewsModal
        isOpen={isReviewsOpen}
        onClose={() => setIsReviewsOpen(false)}
        reviews={[...localReviews, ...reviews]}
        currentUserId={user?.uid || auth.currentUser?.uid || null}
        defaultReviewerName={user?.displayName || user?.email?.split('@')[0] || 'Pitasan Shopper'}
        onSubmitReview={handleSubmitReview}
        onDeleteReview={handleDeleteReview}
        onRequireAuth={(actionLabel) => requireAuth(actionLabel, () => {})}
      />
    </div>
  );
}
