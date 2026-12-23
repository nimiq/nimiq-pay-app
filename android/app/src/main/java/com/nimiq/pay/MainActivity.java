package com.nimiq.pay;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StatusBarColorPlugin.class);
        registerPlugin(SystemGesturesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
