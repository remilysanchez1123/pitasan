import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  User,
  getAuth,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { CartItem, Product } from './data/storeData';

export const PRIMARY_ADMIN_EMAIL = 'sanchez.zairagrace.sabado@gmail.com';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export type GoogleSignInOutcome = 'signed-in' | 'redirecting';

export async function resolvePendingGoogleRedirect() {
  try {
    const result = await getRedirectResult(auth);
    if (result?.user) {
      await ensureUserProfile(result.user);
    }
  } catch (err) {
    console.warn('Redirect sign-in resolution notice:', err);
  }
}

export async function signInWithGoogle(): Promise<GoogleSignInOutcome> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    void ensureUserProfile(result.user).catch((err) => {
      console.warn('Profile sync warning after sign-in:', err);
    });
    return 'signed-in';
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';

    const isPopupBlocked =
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment';
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;

    if (isPopupBlocked && !inIframe) {
      await signInWithRedirect(auth, googleProvider);
      return 'redirecting';
    }

    throw err;
  }
}

export async function signOutUser() {
  await signOut(auth);
}

export async function ensureUserProfile(user: User) {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const safeDisplayName = (
    user.displayName?.trim() ||
    user.email?.split('@')[0] ||
    'Pitasan Shopper'
  ).slice(0, 120);
  const safeEmail = (user.email || '').slice(0, 254);

  try {
    const snap = await getDoc(userRef);
    const payload: Record<string, unknown> = {
      uid: user.uid,
      email: safeEmail,
      displayName: safeDisplayName,
      updatedAt: serverTimestamp(),
    };
    if (user.photoURL) {
      payload.photoURL = user.photoURL.slice(0, 1000);
    }

    if (!snap.exists()) {
      await setDoc(userRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await setDoc(userRef, payload, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export function normalizePhoneNumber(rawPhone: string): string {
  const clean = rawPhone.trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!clean) return '';
  const digits = clean.replace(/\D/g, '');
  if (clean.length < 7 || clean.length > 20 || digits.length < 7 || !/^[0-9+\-() ]+$/.test(clean)) {
    throw new Error('Please enter a valid contact number (7–20 digits, e.g. 0917 123 4567).');
  }
  return clean;
}

export async function updateUserPhoneNumber(uid: string, rawPhone: string): Promise<string> {
  const userPath = `users/${uid}`;
  const cleanPhone = normalizePhoneNumber(rawPhone);
  try {
    await updateDoc(doc(db, 'users', uid), {
      phoneNumber: cleanPhone ? cleanPhone : deleteField(),
      updatedAt: serverTimestamp(),
    });
    return cleanPhone;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function upsertCartItem(uid: string, product: Product, quantity: number) {
  const itemPath = `users/${uid}/cart/${product.id}`;
  const itemRef = doc(db, 'users', uid, 'cart', product.id);
  const boundedQty = Math.max(1, Math.min(999, Math.floor(quantity)));
  try {
    await setDoc(itemRef, {
      userId: uid,
      productId: product.id,
      name: product.name.slice(0, 120),
      displayLabel: product.displayLabel.slice(0, 120),
      price: product.price,
      quantity: boundedQty,
      image: product.image.slice(0, 200000),
      unit: product.unit.slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, itemPath);
  }
}

export async function deleteCartItem(uid: string, productId: string) {
  const itemPath = `users/${uid}/cart/${productId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'cart', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, itemPath);
  }
}

export type PaymentMethod = 'COD' | 'e-Wallet';

export interface OrderCheckoutDetails {
  paymentMethod: PaymentMethod;
  deliveryLocation: string;
  deliveryArea: string;
  distanceRange: string;
  deliveryFee: number;
  contactPhone?: string;
}

export async function placeOrderInFirestore(
  uid: string,
  items: CartItem[],
  details: OrderCheckoutDetails
) {
  const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const orderPath = `users/${uid}/orders/${orderId}`;
  const orderRef = doc(db, 'users', uid, 'orders', orderId);
  const boundedItems = items.slice(0, 50).map((item) => ({
    productId: item.product.id,
    name: item.product.name.slice(0, 120),
    price: item.product.price,
    quantity: item.quantity,
  }));
  const subtotal = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);
  const safeDeliveryFee = Math.max(40, Math.min(140, Math.round(details.deliveryFee)));
  const totalAmount = Number((subtotal + safeDeliveryFee).toFixed(2));
  const safePaymentMethod: PaymentMethod = details.paymentMethod === 'e-Wallet' ? 'e-Wallet' : 'COD';
  const cleanLocation = details.deliveryLocation.trim().slice(0, 300);
  const cleanArea = details.deliveryArea.trim().slice(0, 80);
  const cleanDistance = details.distanceRange.trim().slice(0, 30);
  const cleanPhone = details.contactPhone ? normalizePhoneNumber(details.contactPhone) : '';

  if (cleanLocation.length < 5) {
    throw new Error('Please enter your complete delivery location.');
  }

  const orderPayload: Record<string, unknown> = {
    userId: uid,
    items: boundedItems,
    subtotal,
    deliveryFee: safeDeliveryFee,
    totalAmount,
    deliveryArea: cleanArea,
    distanceRange: cleanDistance,
    status: 'confirmed',
    paymentMethod: safePaymentMethod,
    deliveryLocation: cleanLocation,
    createdAt: serverTimestamp(),
  };
  if (cleanPhone) {
    orderPayload.contactPhone = cleanPhone;
  }

  try {
    const batch = writeBatch(db);
    batch.set(orderRef, orderPayload);
    for (const item of items) {
      batch.delete(doc(db, 'users', uid, 'cart', item.product.id));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, orderPath);
  }
}

export interface SavedAddress {
  id: string;
  label: string;
  areaKey: 'victoria-tarlac' | 'batangas' | 'quezon-city' | 'general-luna';
  distanceTierId: string;
  streetAddress: string;
  barangay: string;
  city: string;
  province: string;
  landmark: string;
  fullAddress: string;
}

export interface SaveAddressInput {
  label: string;
  areaKey: 'victoria-tarlac' | 'batangas' | 'quezon-city' | 'general-luna';
  distanceTierId: string;
  streetAddress: string;
  barangay: string;
  city: string;
  province: string;
  landmark?: string;
}

export async function saveUserAddress(uid: string, input: SaveAddressInput): Promise<string> {
  const addressId = `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const addressPath = `users/${uid}/addresses/${addressId}`;
  const cleanLabel = (input.label.trim() || 'Home').slice(0, 40);
  const cleanStreet = input.streetAddress.trim().slice(0, 100);
  const cleanBarangay = input.barangay.trim().slice(0, 60);
  const cleanCity = input.city.trim().slice(0, 60);
  const cleanProvince = input.province.trim().slice(0, 60);
  const cleanLandmark = (input.landmark || '').trim().slice(0, 80);

  if (!cleanStreet || !cleanBarangay || !cleanCity || !cleanProvince) {
    throw new Error('Please fill out Street, Barangay, City, and Province.');
  }

  const formattedBarangay = cleanBarangay.toLowerCase().startsWith('brgy')
    ? cleanBarangay
    : `Brgy. ${cleanBarangay}`;
  const fullAddress = [
    cleanStreet,
    formattedBarangay,
    cleanCity,
    cleanProvince,
    cleanLandmark ? `Landmark: ${cleanLandmark}` : '',
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 300);

  try {
    await setDoc(doc(db, 'users', uid, 'addresses', addressId), {
      userId: uid,
      label: cleanLabel,
      areaKey: input.areaKey,
      distanceTierId: input.distanceTierId,
      streetAddress: cleanStreet,
      barangay: cleanBarangay,
      city: cleanCity,
      province: cleanProvince,
      landmark: cleanLandmark,
      fullAddress,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return addressId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, addressPath);
  }
}

export async function deleteUserAddress(uid: string, addressId: string) {
  const addressPath = `users/${uid}/addresses/${addressId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'addresses', addressId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, addressPath);
  }
}

export async function migrateLocalDataToFirestore(
  uid: string,
  localCart: CartItem[],
  localAddresses: SavedAddress[]
): Promise<{ migratedCart: number; migratedAddresses: number }> {
  let migratedCart = 0;
  let migratedAddresses = 0;

  if (localCart.length > 0) {
    try {
      const existingCartSnap = await getDocs(
        query(collection(db, 'users', uid, 'cart'), where('userId', '==', uid))
      );
      const existingQtys = new Map<string, number>();
      for (const d of existingCartSnap.docs) {
        const data = d.data();
        const pid = String(data.productId || d.id);
        existingQtys.set(pid, Number(data.quantity || 0));
      }

      for (const item of localCart) {
        if (!item?.product?.id || item.quantity <= 0) continue;
        const currentQty = existingQtys.get(item.product.id) ?? 0;
        const nextQty = Math.min(999, currentQty + item.quantity);
        await upsertCartItem(uid, item.product, nextQty);
        migratedCart += 1;
      }
    } catch (err) {
      console.warn('Local cart migration notice:', err);
    }
  }

  if (localAddresses.length > 0) {
    try {
      const existingAddrSnap = await getDocs(
        query(collection(db, 'users', uid, 'addresses'), where('userId', '==', uid))
      );
      const existingFullSet = new Set(
        existingAddrSnap.docs.map((d) => String(d.data().fullAddress || '').trim().toLowerCase())
      );

      for (const addr of localAddresses) {
        const normalized = addr.fullAddress.trim().toLowerCase();
        if (!normalized || existingFullSet.has(normalized)) continue;
        await saveUserAddress(uid, {
          label: addr.label,
          areaKey: addr.areaKey,
          distanceTierId: addr.distanceTierId,
          streetAddress: addr.streetAddress,
          barangay: addr.barangay,
          city: addr.city,
          province: addr.province,
          landmark: addr.landmark,
        });
        existingFullSet.add(normalized);
        migratedAddresses += 1;
      }
    } catch (err) {
      console.warn('Local address migration notice:', err);
    }
  }

  return { migratedCart, migratedAddresses };
}

export async function saveNewsletterSubscription(uid: string, email: string) {
  const subId = `${uid}_${Date.now()}`;
  const subPath = `subscriptions/${subId}`;
  try {
    await setDoc(doc(db, 'subscriptions', subId), {
      userId: uid,
      email: email.trim().slice(0, 254),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, subPath);
  }
}

export type ReviewAreaKey = 'victoria-tarlac' | 'batangas' | 'quezon-city' | 'general-luna';

export interface ShopperReview {
  id: string;
  userId: string;
  reviewerName: string;
  areaKey: ReviewAreaKey;
  rating: number;
  favoriteItem: string;
  comment: string;
  createdAtMs: number;
  isCommunityDefault?: boolean;
}

export interface SaveReviewInput {
  reviewerName: string;
  areaKey: ReviewAreaKey;
  rating: number;
  favoriteItem?: string;
  comment: string;
}

export async function saveShopperReview(uid: string, input: SaveReviewInput): Promise<string> {
  const reviewId = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const reviewPath = `reviews/${reviewId}`;
  const cleanName = (input.reviewerName.trim() || 'Pitasan Shopper').slice(0, 80);
  const cleanFavorite = (input.favoriteItem || '').trim().slice(0, 80);
  const cleanComment = input.comment.trim().slice(0, 400);
  const boundedRating = Math.max(1, Math.min(5, Math.round(input.rating)));

  if (cleanComment.length < 5) {
    throw new Error('Please write at least 5 characters for your review.');
  }

  try {
    await setDoc(doc(db, 'reviews', reviewId), {
      userId: uid,
      reviewerName: cleanName,
      areaKey: input.areaKey,
      rating: boundedRating,
      favoriteItem: cleanFavorite,
      comment: cleanComment,
      isPublic: true,
      createdAt: serverTimestamp(),
    });
    return reviewId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, reviewPath);
  }
}

export async function deleteShopperReview(reviewId: string) {
  const reviewPath = `reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, reviewPath);
  }
}

export type CatalogSection =
  | 'best-seller'
  | 'veggie'
  | 'fruit'
  | 'weekly-deal'
  | 'healthy-pick';

export interface CatalogItemRecord {
  itemId: string;
  section: CatalogSection;
  name: string;
  displayLabel: string;
  price: number;
  originalPrice?: number;
  badge?: string;
  unit: string;
  category: 'veggie' | 'fruit' | 'wholesome';
  description: string;
  image: string;
  locations: string[];
  isCustom: boolean;
  isDeleted: boolean;
  isPublic: boolean;
  updatedBy: string;
  updatedAtMs?: number;
}

export interface UpsertCatalogItemInput {
  itemId: string;
  section: CatalogSection;
  name: string;
  displayLabel: string;
  price: number;
  originalPrice?: number;
  badge?: string;
  unit: string;
  category: 'veggie' | 'fruit' | 'wholesome';
  description: string;
  image: string;
  locations: string[];
  isCustom: boolean;
  isDeleted: boolean;
}

export interface SiteHeroSettings {
  settingId: string;
  heroTitle: string;
  heroSubtitle: string;
  heroCtaLabel: string;
  heroImage: string;
  isPublic: boolean;
  updatedBy: string;
  updatedAtMs?: number;
}

export interface SaveHeroSettingsInput {
  heroTitle: string;
  heroSubtitle: string;
  heroCtaLabel: string;
  heroImage: string;
}

export interface ViewerAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  phoneNumber?: string;
  role: 'viewer' | 'admin';
  accountStatus: 'active' | 'suspended';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AdminRecord {
  uid: string;
  email: string;
  displayName: string;
  grantedBy: string;
  createdAtMs: number;
}

export async function checkIsAdmin(uid: string, email?: string | null): Promise<boolean> {
  if (email && email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL) {
    return true;
  }
  const adminPath = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, adminPath);
  }
}

export async function upsertCatalogItem(
  adminUid: string,
  input: UpsertCatalogItemInput
): Promise<void> {
  const cleanId = input.itemId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleanId) {
    throw new Error('A valid product ID is required.');
  }

  const cleanName = input.name.trim().slice(0, 120);
  const cleanLabel = (input.displayLabel.trim() || cleanName).slice(0, 120);
  const cleanUnit = (input.unit.trim() || 'per pack').slice(0, 40);
  const cleanDescription = input.description.trim().slice(0, 400);
  const cleanImage = input.image.trim();
  const safePrice = Number(input.price);

  if (!cleanName) {
    throw new Error('Product name is required.');
  }
  if (!Number.isFinite(safePrice) || safePrice <= 0 || safePrice > 100000) {
    throw new Error('Price must be greater than ₱0 and at most ₱100,000.');
  }
  if (!cleanImage || cleanImage.length > 200000) {
    throw new Error('Please provide a valid image (under 200KB if uploaded).');
  }

  const payload: Record<string, unknown> = {
    itemId: cleanId,
    section: input.section,
    name: cleanName,
    displayLabel: cleanLabel,
    price: Number(safePrice.toFixed(2)),
    unit: cleanUnit,
    category: input.category,
    description: cleanDescription,
    image: cleanImage,
    locations: input.locations.slice(0, 10),
    isCustom: Boolean(input.isCustom),
    isDeleted: Boolean(input.isDeleted),
    isPublic: true,
    updatedBy: adminUid,
    updatedAt: serverTimestamp(),
  };

  if (
    input.originalPrice !== undefined &&
    Number.isFinite(input.originalPrice) &&
    input.originalPrice > 0 &&
    input.originalPrice <= 100000
  ) {
    payload.originalPrice = Number(input.originalPrice.toFixed(2));
  }

  const cleanBadge = (input.badge || '').trim().slice(0, 40);
  if (cleanBadge) {
    payload.badge = cleanBadge;
  }

  const itemPath = `catalogItems/${cleanId}`;
  try {
    await setDoc(doc(db, 'catalogItems', cleanId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, itemPath);
  }
}

export async function deleteCatalogItem(itemId: string): Promise<void> {
  const itemPath = `catalogItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'catalogItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, itemPath);
  }
}

export async function saveHeroSettings(
  adminUid: string,
  input: SaveHeroSettingsInput
): Promise<void> {
  const cleanTitle = input.heroTitle.trim().slice(0, 120);
  const cleanSubtitle = input.heroSubtitle.trim().slice(0, 200);
  const cleanCta = input.heroCtaLabel.trim().slice(0, 40);
  const cleanImage = input.heroImage.trim();

  if (!cleanTitle || !cleanSubtitle || !cleanCta) {
    throw new Error('Hero headline, subtitle, and button label are required.');
  }
  if (!cleanImage || cleanImage.length > 200000) {
    throw new Error('Please choose or upload a hero image under 200KB.');
  }

  const settingPath = 'siteSettings/hero';
  try {
    await setDoc(doc(db, 'siteSettings', 'hero'), {
      settingId: 'hero',
      heroTitle: cleanTitle,
      heroSubtitle: cleanSubtitle,
      heroCtaLabel: cleanCta,
      heroImage: cleanImage,
      isPublic: true,
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, settingPath);
  }
}

export async function deleteHeroSettings(): Promise<void> {
  const settingPath = 'siteSettings/hero';
  try {
    await deleteDoc(doc(db, 'siteSettings', 'hero'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, settingPath);
  }
}

export async function updateViewerAccountStatus(
  uid: string,
  accountStatus: 'active' | 'suspended'
): Promise<void> {
  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      accountStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function setAdminPrivilege(
  actorUid: string,
  targetUser: { uid: string; email: string; displayName: string },
  makeAdmin: boolean
): Promise<void> {
  if (!makeAdmin) {
    if (targetUser.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL) {
      throw new Error('The primary owner account cannot have admin access revoked.');
    }
    if (targetUser.uid === actorUid) {
      throw new Error('You cannot revoke your own admin access.');
    }
  }

  const targetPath = `admins/${targetUser.uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', targetUser.uid), {
      role: makeAdmin ? 'admin' : 'viewer',
      updatedAt: serverTimestamp(),
    });
    if (makeAdmin) {
      batch.set(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        email: targetUser.email.slice(0, 254),
        displayName: (targetUser.displayName || 'Pitasan Admin').slice(0, 120),
        grantedBy: actorUid,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.delete(doc(db, 'admins', targetUser.uid));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, targetPath);
  }
}

export type OrderStatus =
  | 'confirmed'
  | 'packing'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered';

export interface AdminOrderItem {
  productId?: string;
  name: string;
  price: number;
  quantity: number;
}

export interface AdminCustomerOrderRecord {
  orderId: string;
  userId: string;
  items: AdminOrderItem[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  deliveryArea: string;
  distanceRange: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  deliveryLocation: string;
  contactPhone?: string;
  createdAtMs: number;
}

export async function updateCustomerOrderStatus(
  userId: string,
  orderId: string,
  status: OrderStatus
): Promise<void> {
  const orderPath = `users/${userId}/orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'orders', orderId), {
      status,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, orderPath);
  }
}

export type RecipeSubmissionStatus = 'pending' | 'approved' | 'declined';
export type CommunityRecipeCategory = 'quick-and-easy' | 'everyday-ulam' | 'handaan-specials';

export interface SubmittedRecipeRecord {
  recipeId: string;
  userId: string;
  authorName: string;
  name: string;
  category: CommunityRecipeCategory;
  cookingTime: string;
  servings: string;
  image: string;
  ingredients: string[];
  steps: string[];
  status: RecipeSubmissionStatus;
  adminNote?: string;
  reviewedBy?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SubmitRecipeInput {
  name: string;
  category: CommunityRecipeCategory;
  cookingTime: string;
  servings: string;
  image?: string;
  ingredients: string[];
  steps: string[];
}

export async function submitCommunityRecipe(
  uid: string,
  authorName: string,
  input: SubmitRecipeInput
): Promise<string> {
  const recipeId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const recipePath = `recipes/${recipeId}`;
  const cleanName = input.name.trim().slice(0, 120);
  const cleanAuthor = (authorName.trim() || 'Pitasan Home Cook').slice(0, 120);
  const cleanTime = (input.cookingTime.trim() || '20–25 minutes').slice(0, 60);
  const cleanServings = (input.servings.trim() || '4 servings').slice(0, 60);
  const cleanImage = (input.image?.trim() || '/assets/extracted/dish-ginisang-kangkong.png').slice(
    0,
    200000
  );
  const cleanIngredients = input.ingredients
    .map((line) => line.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 40);
  const cleanSteps = input.steps
    .map((line) => line.trim().slice(0, 400))
    .filter(Boolean)
    .slice(0, 40);

  if (!cleanName) {
    throw new Error('Please enter a recipe title.');
  }
  if (cleanIngredients.length === 0) {
    throw new Error('Please list at least one ingredient.');
  }
  if (cleanSteps.length === 0) {
    throw new Error('Please provide at least one cooking step.');
  }

  try {
    await setDoc(doc(db, 'recipes', recipeId), {
      recipeId,
      userId: uid,
      authorName: cleanAuthor,
      name: cleanName,
      category: input.category,
      cookingTime: cleanTime,
      servings: cleanServings,
      image: cleanImage,
      ingredients: cleanIngredients,
      steps: cleanSteps,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return recipeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, recipePath);
  }
}

export async function moderateCommunityRecipe(
  adminUid: string,
  recipeId: string,
  status: RecipeSubmissionStatus,
  adminNote?: string
): Promise<void> {
  const recipePath = `recipes/${recipeId}`;
  const cleanNote = (adminNote || '').trim().slice(0, 300);
  try {
    await updateDoc(doc(db, 'recipes', recipeId), {
      status,
      adminNote: cleanNote,
      reviewedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, recipePath);
  }
}

export async function deleteCommunityRecipe(recipeId: string): Promise<void> {
  const recipePath = `recipes/${recipeId}`;
  try {
    await deleteDoc(doc(db, 'recipes', recipeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, recipePath);
  }
}

