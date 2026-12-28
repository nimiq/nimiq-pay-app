package com.nimiq.pay;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StatusBarColor")
public class StatusBarColorPlugin extends Plugin {

    private final ColorDrawable strip = new ColorDrawable(Color.TRANSPARENT);
    private boolean attached = false;

    @PluginMethod
    public void setColor(PluginCall call) {
        String color = call.getString("color");
        if (color == null) {
            call.reject("color is required");
            return;
        }
        int stripColor;
        try {
            stripColor = Color.parseColor(color);
        } catch (IllegalArgumentException e) {
            call.reject("Invalid color: " + color);
            return;
        }
        getActivity()
            .runOnUiThread(() -> {
                if (!attached) {
                    View decorView = getActivity().getWindow().getDecorView();
                    decorView.getOverlay().add(strip);
                    decorView.getViewTreeObserver().addOnGlobalLayoutListener(this::fitStripAboveWebView);
                    attached = true;
                }
                fitStripAboveWebView();
                strip.setColor(stripColor);
                call.resolve();
            });
    }

    private void fitStripAboveWebView() {
        int[] webViewLocation = new int[2];
        getBridge().getWebView().getLocationInWindow(webViewLocation);
        strip.setBounds(0, 0, getActivity().getWindow().getDecorView().getWidth(), webViewLocation[1]);
    }
}
