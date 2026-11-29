package com.dayplana.planner;

import android.app.Activity;
import androidx.annotation.NonNull;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Native Google Play Billing v8 Capacitor Plugin for Planaday Pro (One-Time Lifetime & Optional Subscriptions).
 * Supports product queries, launchBillingFlow, automatic acknowledgement, and purchase restoration.
 */
@CapacitorPlugin(name = "PlanadayBilling")
public class PlanadayBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private BillingClient billingClient;
    private PluginCall pendingPurchaseCall;
    private final Map<String, ProductDetails> productCache = new ConcurrentHashMap<>();

    @Override
    public void load() {
        billingClient = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(
                PendingPurchasesParams.newBuilder()
                    .enableOneTimeProducts()
                    .build()
            )
            .enableAutoServiceReconnection()
            .build();
    }

    private void ensureConnected(Runnable onReady, PluginCall failCall) {
        if (billingClient == null) {
            failCall.reject("BillingClient unavailable.");
            return;
        }
        if (billingClient.isReady()) {
            onReady.run();
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    onReady.run();
                } else {
                    failCall.reject("Google Play Billing unavailable: " + billingResult.getDebugMessage());
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // Reconnects lazily on next call
            }
        });
    }

    @PluginMethod
    public void queryProducts(PluginCall call) {
        JSArray idsArr = call.getArray("productIds");
        if (idsArr == null || idsArr.length() == 0) {
            JSObject out = new JSObject();
            out.put("products", new JSArray());
            call.resolve(out);
            return;
        }
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < idsArr.length(); i++) {
            try {
                ids.add(idsArr.getString(i));
            } catch (Exception ignored) {}
        }

        ensureConnected(() -> {
            List<QueryProductDetailsParams.Product> inappList = new ArrayList<>();
            for (String id : ids) {
                inappList.add(QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(id)
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build());
            }
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(inappList)
                .build();

            billingClient.queryProductDetailsAsync(params, (result, products) -> {
                JSArray arr = new JSArray();
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    for (ProductDetails d : products.getProductDetailsList()) {
                        productCache.put(d.getProductId(), d);
                        JSObject item = new JSObject();
                        item.put("productId", d.getProductId());
                        item.put("title", d.getTitle());
                        item.put("description", d.getDescription());
                        item.put("billingType", BillingClient.ProductType.SUBS.equals(d.getProductType()) ? "subscription" : "one_time");
                        if (d.getOneTimePurchaseOfferDetails() != null) {
                            item.put("formattedPrice", d.getOneTimePurchaseOfferDetails().getFormattedPrice());
                        } else {
                            item.put("formattedPrice", "");
                        }
                        arr.put(item);
                    }
                }
                JSObject out = new JSObject();
                out.put("products", arr);
                call.resolve(out);
            });
        }, call);
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String productId = call.getString("productId", "");
        String billingType = call.getString("billingType", "one_time");
        if (productId == null || productId.isEmpty()) {
            call.reject("Missing productId");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        ensureConnected(() -> {
            String prodType = "subscription".equals(billingType) ? BillingClient.ProductType.SUBS : BillingClient.ProductType.INAPP;
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(productId)
                        .setProductType(prodType)
                        .build()
                ))
                .build();
            billingClient.queryProductDetailsAsync(params, (res, products) -> {
                List<ProductDetails> detailsList = products.getProductDetailsList();
                if (res.getResponseCode() != BillingClient.BillingResponseCode.OK || detailsList.isEmpty()) {
                    JSObject out = new JSObject();
                    out.put("ok", false);
                    out.put("error", "Product not found in Google Play Console (" + productId + ").");
                    call.resolve(out);
                    return;
                }
                ProductDetails details = detailsList.get(0);
                BillingFlowParams.ProductDetailsParams.Builder pdp = BillingFlowParams.ProductDetailsParams.newBuilder()
                    .setProductDetails(details);
                if (BillingClient.ProductType.SUBS.equals(prodType)
                    && details.getSubscriptionOfferDetails() != null
                    && !details.getSubscriptionOfferDetails().isEmpty()) {
                    pdp.setOfferToken(details.getSubscriptionOfferDetails().get(0).getOfferToken());
                }
                BillingFlowParams flowParams = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(pdp.build()))
                    .build();
                pendingPurchaseCall = call;
                activity.runOnUiThread(() -> {
                    BillingResult launchRes = billingClient.launchBillingFlow(activity, flowParams);
                    if (launchRes.getResponseCode() != BillingClient.BillingResponseCode.OK && pendingPurchaseCall != null) {
                        JSObject out = new JSObject();
                        out.put("ok", false);
                        out.put("error", launchRes.getDebugMessage());
                        pendingPurchaseCall.resolve(out);
                        pendingPurchaseCall = null;
                    }
                });
            });
        }, call);
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult billingResult, List<Purchase> purchases) {
        if (pendingPurchaseCall == null) return;
        PluginCall call = pendingPurchaseCall;
        pendingPurchaseCall = null;

        if (billingResult.getResponseCode() != BillingClient.BillingResponseCode.OK || purchases == null || purchases.isEmpty()) {
            JSObject out = new JSObject();
            out.put("ok", false);
            out.put("error", billingResult.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED
                ? "Purchase cancelled."
                : billingResult.getDebugMessage());
            call.resolve(out);
            return;
        }

        Purchase p = purchases.get(0);
        if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
            if (!p.isAcknowledged()) {
                AcknowledgePurchaseParams ackParams = AcknowledgePurchaseParams.newBuilder()
                    .setPurchaseToken(p.getPurchaseToken())
                    .build();
                billingClient.acknowledgePurchase(ackParams, ackRes -> {
                    JSObject out = new JSObject();
                    out.put("ok", ackRes.getResponseCode() == BillingClient.BillingResponseCode.OK);
                    out.put("productId", p.getProducts().isEmpty() ? "" : p.getProducts().get(0));
                    out.put("purchaseToken", p.getPurchaseToken());
                    out.put("orderId", p.getOrderId());
                    out.put("acknowledged", ackRes.getResponseCode() == BillingClient.BillingResponseCode.OK);
                    call.resolve(out);
                });
            } else {
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("productId", p.getProducts().isEmpty() ? "" : p.getProducts().get(0));
                out.put("purchaseToken", p.getPurchaseToken());
                out.put("orderId", p.getOrderId());
                out.put("acknowledged", true);
                call.resolve(out);
            }
        } else {
            JSObject out = new JSObject();
            out.put("ok", false);
            out.put("error", "Purchase pending verification by Google Play.");
            call.resolve(out);
        }
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        ensureConnected(() -> {
            JSArray all = new JSArray();
            billingClient.queryPurchasesAsync(
                QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(),
                (res1, list1) -> {
                    if (res1.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        call.reject("Google Play could not check one-time purchases.");
                        return;
                    }
                    if (list1 != null) for (Purchase p : list1) all.put(serializePurchase(p));
                    billingClient.queryPurchasesAsync(
                        QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(),
                        (res2, list2) -> {
                            if (res2.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                                call.reject("Google Play could not check subscriptions.");
                                return;
                            }
                            if (list2 != null) for (Purchase p : list2) all.put(serializePurchase(p));
                            JSObject out = new JSObject();
                            out.put("purchases", all);
                            call.resolve(out);
                        }
                    );
                }
            );
        }, call);
    }

    private JSObject serializePurchase(Purchase p) {
        JSObject obj = new JSObject();
        obj.put("productId", p.getProducts().isEmpty() ? "" : p.getProducts().get(0));
        obj.put("purchaseToken", p.getPurchaseToken());
        obj.put("purchaseState", p.getPurchaseState());
        obj.put("acknowledged", p.isAcknowledged());
        obj.put("purchaseTime", p.getPurchaseTime());
        return obj;
    }
}
