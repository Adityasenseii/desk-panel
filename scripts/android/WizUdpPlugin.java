package __PACKAGE__;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/**
 * Talks to Philips WiZ bulbs on the local network (UDP port 38899), so the bulb works
 * from the phone without the PC hub or the WiZ cloud.
 */
@CapacitorPlugin(name = "WizUdp")
public class WizUdpPlugin extends Plugin {
    private static final int PORT = 38899;

    @PluginMethod
    public void send(PluginCall call) {
        final String ip = call.getString("ip");
        final String message = call.getString("message");
        final int timeout = call.getInt("timeout", 1500);
        if (ip == null || message == null) { call.reject("Missing ip or message"); return; }
        new Thread(() -> {
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setSoTimeout(timeout);
                byte[] data = message.getBytes(StandardCharsets.UTF_8);
                socket.send(new DatagramPacket(data, data.length, InetAddress.getByName(ip), PORT));
                byte[] buf = new byte[4096];
                DatagramPacket reply = new DatagramPacket(buf, buf.length);
                socket.receive(reply);
                JSObject ret = new JSObject();
                ret.put("response", new String(reply.getData(), 0, reply.getLength(), StandardCharsets.UTF_8));
                ret.put("from", reply.getAddress().getHostAddress());
                call.resolve(ret);
            } catch (SocketTimeoutException e) {
                call.reject("The bulb did not answer. Check its IP and that Allow local communication is on in the WiZ app.");
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void discover(PluginCall call) {
        final int timeout = call.getInt("timeout", 2500);
        new Thread(() -> {
            JSArray bulbs = new JSArray();
            Set<String> seen = new HashSet<>();
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                socket.setSoTimeout(250);
                byte[] data = "{\"method\":\"getPilot\",\"params\":{}}".getBytes(StandardCharsets.UTF_8);
                InetAddress broadcast = InetAddress.getByName("255.255.255.255");
                long end = System.currentTimeMillis() + timeout, nextSend = 0;
                byte[] buf = new byte[4096];
                while (System.currentTimeMillis() < end) {
                    if (System.currentTimeMillis() >= nextSend) {
                        socket.send(new DatagramPacket(data, data.length, broadcast, PORT));
                        nextSend = System.currentTimeMillis() + 800;
                    }
                    try {
                        DatagramPacket reply = new DatagramPacket(buf, buf.length);
                        socket.receive(reply);
                        String ip = reply.getAddress().getHostAddress();
                        if (seen.add(ip)) {
                            JSObject b = new JSObject();
                            b.put("ip", ip);
                            try {
                                JSONObject r = new JSONObject(new String(reply.getData(), 0, reply.getLength(), StandardCharsets.UTF_8));
                                b.put("mac", r.optJSONObject("result") != null ? r.getJSONObject("result").optString("mac", "") : "");
                            } catch (Exception ignored) { b.put("mac", ""); }
                            bulbs.put(b);
                        }
                    } catch (SocketTimeoutException ignored) { }
                }
                JSObject ret = new JSObject();
                ret.put("bulbs", bulbs);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        }).start();
    }
}
