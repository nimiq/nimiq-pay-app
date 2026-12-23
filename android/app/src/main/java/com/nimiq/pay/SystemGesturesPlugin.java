package com.nimiq.pay;

import android.graphics.Rect;
import androidx.core.view.ViewCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "SystemGestures")
public class SystemGesturesPlugin extends Plugin {

    @PluginMethod
    public void setExclusionRects(PluginCall call) {
        JSArray items = call.getArray("rects");
        if (items == null) {
            call.reject("rects is required");
            return;
        }
        List<Rect> rects = new ArrayList<>();
        try {
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                rects.add(new Rect(item.getInt("left"), item.getInt("top"), item.getInt("right"), item.getInt("bottom")));
            }
        } catch (JSONException e) {
            call.reject("Invalid rects");
            return;
        }
        getActivity()
            .runOnUiThread(() -> {
                ViewCompat.setSystemGestureExclusionRects(getBridge().getWebView(), rects);
                call.resolve();
            });
    }
}
