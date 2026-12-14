package com.miserviciospublicos.movil;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.OutputStream;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(
    name = "BluetoothPrinter",
    permissions = {
        @Permission(
            alias = "bluetooth",
            strings = {
                Manifest.permission.BLUETOOTH,
                Manifest.permission.BLUETOOTH_ADMIN,
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            }
        )
    }
)
public class BluetoothPrinterPlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private boolean hasBtPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    @PluginMethod
    public void listPairedDevices(PluginCall call) {
        if (!hasBtPermissions()) {
            requestPermissionForAlias("bluetooth", call, "btPermCallback");
            return;
        }
        returnPairedDevices(call);
    }

    @PermissionCallback
    private void btPermCallback(PluginCall call) {
        if (hasBtPermissions()) {
            returnPairedDevices(call);
        } else {
            call.reject("Permiso Bluetooth denegado por el usuario");
        }
    }

    private void returnPairedDevices(PluginCall call) {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            call.reject("Este dispositivo no tiene adaptador Bluetooth");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Active el Bluetooth del teléfono antes de buscar impresoras");
            return;
        }
        Set<BluetoothDevice> paired = adapter.getBondedDevices();
        JSArray devices = new JSArray();
        for (BluetoothDevice d : paired) {
            JSObject obj = new JSObject();
            obj.put("name", d.getName() != null ? d.getName() : "Impresora");
            obj.put("address", d.getAddress());
            devices.put(obj);
        }
        JSObject ret = new JSObject();
        ret.put("devices", devices);
        call.resolve(ret);
    }

    @PluginMethod
    public void printRaw(PluginCall call) {
        String address = call.getString("address");
        String base64Data = call.getString("base64Data");
        if (address == null || base64Data == null) {
            call.reject("address y base64Data son requeridos");
            return;
        }
        if (!hasBtPermissions()) {
            call.reject("Permiso Bluetooth no concedido");
            return;
        }

        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                BluetoothDevice device = adapter.getRemoteDevice(address);
                socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                adapter.cancelDiscovery();
                socket.connect();

                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                OutputStream os = socket.getOutputStream();
                int chunkSize = 512;
                for (int offset = 0; offset < bytes.length; offset += chunkSize) {
                    int len = Math.min(chunkSize, bytes.length - offset);
                    os.write(bytes, offset, len);
                    os.flush();
                    if (offset + chunkSize < bytes.length) {
                        Thread.sleep(15);
                    }
                }
                Thread.sleep(600);
                os.close();
                socket.close();

                call.resolve();
            } catch (Exception e) {
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) {}
                }
                call.reject("Error al imprimir por Bluetooth: " + e.getMessage());
            }
        }).start();
    }
}
