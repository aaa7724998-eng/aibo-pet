package com.aibopet.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PetHealthConnectPlugin.class);
        registerPlugin(PetBackgroundPlugin.class);
        registerPlugin(PetUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
