package co.tuapo.reproductor;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkInfo;
import android.net.NetworkRequest;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Pantalla completa: WebView contra el nodo, con página local y reintento cuando no responde. */
public class MainActivity extends Activity {
    private static final long[] ESPERAS_REINTENTO_MS = {3_000, 5_000, 10_000, 15_000, 30_000};
    private static final long PULSACION_LARGA_MS = 3_000;
    private static final float ZONA_ESQUINA = 0.12f;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService sondeos = Executors.newSingleThreadExecutor();
    private final GestoOculto esquina = new GestoOculto(5, 4_000);

    private Ajustes ajustes;
    private FrameLayout raiz;
    private WebView web;
    private PuenteNativo puente;
    private volatile PoliticaNavegacion politica;
    private CacheMedia cache;
    private String urlCargada;
    private boolean sinNodo;
    private boolean redPerdida;
    private int intento;
    private boolean sondeando;
    private boolean pulsacionAtendida;
    private boolean dialogoPinAbierto;
    private ConnectivityManager.NetworkCallback vigiaRed;

    private final Runnable sondear = this::sondearNodo;

    @Override
    protected void onCreate(Bundle guardado) {
        super.onCreate(guardado);
        ajustes = Ajustes.cargar(this);
        if (!ajustes.completa()) {
            abrirConfiguracion();
            finish();
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams a = getWindow().getAttributes();
            a.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(a);
        }
        raiz = new FrameLayout(this);
        raiz.setBackgroundColor(0xFF000000);
        raiz.setKeepScreenOn(true);
        setContentView(raiz);

        String id = Identidad.obtener(new File(getFilesDir(), "identidad.properties"));
        puente = new PuenteNativo(id, BuildConfig.VERSION_NAME, ajustes.tipo());
        // filesDir y no cacheDir: el sistema vacía cacheDir justo cuando falta espacio, y esta
        // caché es la que mantiene la publicidad con el nodo caído. El tope lo pone la app.
        cache = new CacheMedia(new File(getFilesDir(), "media"), ajustes.cacheMb() * 1024L * 1024L);

        if (Build.VERSION.SDK_INT >= 33) {
            // Desde el target 36 la tecla atrás ya no llega por onBackPressed.
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> { });
        }
        crearWeb();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web == null) return;
        Ajustes actuales = Ajustes.cargar(this);
        if (!actuales.completa()) {
            abrirConfiguracion();
            finish();
            return;
        }
        ajustes = actuales;
        cache.cambiarTope(ajustes.cacheMb() * 1024L * 1024L);
        puente.cambiarTipo(ajustes.tipo());
        aplicarOrientacion();
        aplicarInmersivo();
        web.onResume();
        String url = ajustes.urlInicial();
        if (!url.equals(urlCargada)) cargar(url);
        if (ajustes.esKiosco()) fijarPantalla(); else soltarPantalla();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (web != null) vigilarRed(true);
    }

    @Override
    protected void onStop() {
        super.onStop();
        vigilarRed(false);
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        sondeos.shutdownNow();
        if (cache != null) cache.cerrar();
        if (web != null) {
            raiz.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean foco) {
        super.onWindowFocusChanged(foco);
        if (foco && web != null) aplicarInmersivo();
    }

    // ---- WebView ----

    private void crearWeb() {
        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.setKeepScreenOn(true);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setUserAgentString(s.getUserAgentString() + " TuApoReproductor/" + BuildConfig.VERSION_NAME);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) s.setSafeBrowsingEnabled(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        web.addJavascriptInterface(puente, PuenteNativo.NOMBRE);
        web.setWebViewClient(new Cliente());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) { r.deny(); }
            // Sin esto el <video> sin cartel muestra el icono gris de reproducción.
            @Override public Bitmap getDefaultVideoPoster() {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }
        });
        raiz.addView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
    }

    private void cargar(String url) {
        NodoUrl n = ajustes.nodo();
        politica = new PoliticaNavegacion(n.comoOrigen());
        urlCargada = url;
        sinNodo = false;
        puente.marcoPrincipalEnNodo(true);
        web.loadUrl(url);
    }

    private void mostrarSinNodo() {
        if (web == null) return;
        sinNodo = true;
        puente.marcoPrincipalEnNodo(false);
        web.stopLoading();
        web.loadDataWithBaseURL(null, PaginaLocal.html(ajustes.esKiosco(), ajustes.nodo().origen()),
                "text/html", "utf-8", null);
        programarSondeo();
    }

    private void programarSondeo() {
        ui.removeCallbacks(sondear);
        long espera = ESPERAS_REINTENTO_MS[Math.min(intento, ESPERAS_REINTENTO_MS.length - 1)];
        intento++;
        ui.postDelayed(sondear, espera);
    }

    /** Sondea sin tocar lo que se ve: la página local solo se cambia si el nodo ya responde. */
    private void sondearNodo() {
        if (sondeando || sondeos.isShutdown() || ajustes == null || ajustes.nodo() == null) return;
        sondeando = true;
        String destino = ajustes.urlInicial();
        sondeos.execute(() -> {
            boolean vivo = responde(destino);
            ui.post(() -> {
                sondeando = false;
                if (web == null) return;
                if (vivo) {
                    intento = 0;
                    if (sinNodo || redPerdida) {
                        redPerdida = false;
                        cargar(ajustes.urlInicial());
                    }
                } else if (sinNodo || redPerdida) {
                    programarSondeo();
                }
            });
        });
    }

    private static boolean responde(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(3_000);
            c.setReadTimeout(5_000);
            c.setInstanceFollowRedirects(false);
            int codigo = c.getResponseCode();
            return codigo >= 200 && codigo < 500;
        } catch (IOException | RuntimeException e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void vigilarRed(boolean activar) {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        if (!activar) {
            if (vigiaRed != null) cm.unregisterNetworkCallback(vigiaRed);
            vigiaRed = null;
            return;
        }
        if (vigiaRed != null) return;
        vigiaRed = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network red) {
                ui.post(() -> {
                    if (sinNodo || redPerdida) {
                        intento = 0;
                        ui.removeCallbacks(sondear);
                        sondearNodo();
                    }
                });
            }
            @Override public void onLost(Network red) {
                ui.post(() -> {
                    NetworkInfo activa = cm.getActiveNetworkInfo();
                    if (activa == null || !activa.isConnected()) redPerdida = true;
                });
            }
        };
        cm.registerNetworkCallback(new NetworkRequest.Builder().build(), vigiaRed);
    }

    private final class Cliente extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String url = r.getUrl().toString();
            PoliticaNavegacion p = politica;
            if (p == null) return true;
            return r.isForMainFrame() ? !p.permiteNavegacionPrincipal(url) : !p.permiteSubmarco(url);
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, String url) {
            PoliticaNavegacion p = politica;
            return p == null || !p.permiteNavegacionPrincipal(url); // Android < 7: solo marco principal
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            PoliticaNavegacion p = politica;
            String url = r.getUrl().toString();
            if (p == null) return bloqueada();
            if (r.isForMainFrame()) {
                if (url.startsWith("data:") || url.startsWith("about:")) return null; // página local
                return p.permiteNavegacionPrincipal(url) ? null : bloqueada();
            }
            if (!p.permiteSubrecurso(url)) return bloqueada();
            String id = "GET".equals(r.getMethod()) ? p.idMedia(url) : null;
            return id == null ? null : desdeCache(id, url, r.getRequestHeaders());
        }

        @Override
        public void onPageStarted(WebView v, String url, Bitmap icono) {
            PoliticaNavegacion p = politica;
            puente.marcoPrincipalEnNodo(p != null && !sinNodo && p.esDelNodo(url));
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            PoliticaNavegacion p = politica;
            if (p != null && p.esDelNodo(url) && !sinNodo) {
                intento = 0;
                ui.removeCallbacks(sondear);
            }
        }

        // El onReceivedError de API 23 delega en este solo para el marco principal.
        @SuppressWarnings("deprecation")
        @Override
        public void onReceivedError(WebView v, int codigo, String descripcion, String url) {
            PoliticaNavegacion p = politica;
            if (p != null && p.esDelNodo(url)) mostrarSinNodo();
        }

        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
            if (r.isForMainFrame() && res.getStatusCode() >= 500) mostrarSinNodo();
        }

        @Override
        public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel();
            PoliticaNavegacion p = politica;
            if (p != null && p.esDelNodo(e.getUrl())) mostrarSinNodo();
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            // Sin devolver true el sistema mata la app y queda el televisor en el launcher.
            raiz.removeView(v);
            v.destroy();
            crearWeb();
            cargar(ajustes.urlInicial());
            return true;
        }
    }

    private static WebResourceResponse bloqueada() {
        return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    /** @return null si no está guardada: el WebView la pide directa al nodo, Range incluido. */
    private WebResourceResponse desdeCache(String id, String url, Map<String, String> cabeceras) {
        CacheMedia c = cache;
        if (c == null) return null;
        // La URL del archivo sin query: el id identifica la pieza, no el parámetro anti-caché.
        int q = url.indexOf('?');
        String limpia = q < 0 ? url : url.substring(0, q);
        CacheMedia.Entrada e = c.buscar(id);
        if (e == null) {
            c.solicitarDescarga(limpia, id);
            return null;
        }
        c.revalidarSiToca(limpia, id);

        String rango = null;
        for (Map.Entry<String, String> h : cabeceras.entrySet()) {
            if ("range".equalsIgnoreCase(h.getKey())) rango = h.getValue();
        }
        RangoHttp plan = RangoHttp.resolver(rango, e.longitud);
        Map<String, String> salida = new HashMap<>();
        salida.put("Accept-Ranges", "bytes");
        salida.put("Content-Length", Long.toString(plan.longitud()));
        // Sin ETag a propósito: así Chromium no manda If-Range y no hay que evaluarlo.
        salida.put("Cache-Control", "no-store");
        if (plan.contentRange() != null) salida.put("Content-Range", plan.contentRange());
        try {
            return new WebResourceResponse(e.mime, null, plan.estado, plan.razon(), salida,
                    plan.longitud() == 0 ? new ByteArrayInputStream(new byte[0])
                            : new FlujoAcotado(e.archivo, plan.inicio, plan.longitud()));
        } catch (IOException x) {
            return null;
        }
    }

    // ---- Pantalla ----

    private void aplicarOrientacion() {
        if (!ajustes.esKiosco()) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            return;
        }
        String o = ajustes.orientacion();
        setRequestedOrientation(Ajustes.ORI_HORIZONTAL.equals(o) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : Ajustes.ORI_VERTICAL.equals(o) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
    }

    @SuppressWarnings("deprecation")
    private void aplicarInmersivo() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    @SuppressWarnings("deprecation")
    private boolean pantallaFijada() {
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return false;
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE
                : am.isInLockTaskMode();
    }

    private void fijarPantalla() {
        if (dialogoPinAbierto || pantallaFijada()) return;
        try {
            startLockTask();
        } catch (RuntimeException e) {
            Toast.makeText(this, "No se pudo fijar la pantalla", Toast.LENGTH_LONG).show();
        }
    }

    private void soltarPantalla() {
        if (!pantallaFijada()) return;
        try {
            stopLockTask();
        } catch (RuntimeException ignorado) {
            // no estaba fijada por esta app
        }
    }

    // ---- Entrada: gestos ocultos y tecla atrás ----

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && raiz != null
                && e.getX() < raiz.getWidth() * ZONA_ESQUINA
                && e.getY() < raiz.getHeight() * ZONA_ESQUINA
                && esquina.toque(e.getEventTime())) {
            pedirAcceso();
        }
        return super.dispatchTouchEvent(e);
    }

    // Atrás se anula en tres vías a propósito: tecla (mando), callback (API 33+) y onBackPressed.
    @SuppressLint("GestureBackNavigation")
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_BACK) return true; // ni el mando ni la tablet sacan de la pantalla
        boolean tecla = k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER
                || k == KeyEvent.KEYCODE_MENU || k == KeyEvent.KEYCODE_BUTTON_A;
        if (tecla) {
            if (e.getAction() == KeyEvent.ACTION_DOWN
                    && e.getEventTime() - e.getDownTime() >= PULSACION_LARGA_MS && !pulsacionAtendida) {
                pulsacionAtendida = true;
                pedirAcceso();
                return true;
            }
            if (e.getAction() == KeyEvent.ACTION_UP && pulsacionAtendida) {
                pulsacionAtendida = false;
                return true;
            }
        }
        return super.dispatchKeyEvent(e);
    }

    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        // Se ignora a propósito: es una pantalla desatendida.
    }

    private void pedirAcceso() {
        if (dialogoPinAbierto) return;
        if (ajustes.pinHash() == null) {
            entrarAConfiguracion();
            return;
        }
        long espera = ajustes.pinBloqueadoHasta() - System.currentTimeMillis();
        // Reloj movido hacia atrás: nunca bloquear más que el máximo posible.
        if (espera > 0 && espera <= Pin.esperaTrasFallosMs(Integer.MAX_VALUE)) {
            Toast.makeText(this, "Demasiados intentos. Espere " + (espera / 1000 + 1) + " s", Toast.LENGTH_LONG).show();
            return;
        }
        EditText campo = new EditText(this);
        campo.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        campo.setGravity(Gravity.CENTER);
        campo.setSingleLine(true);
        campo.setImeOptions(EditorInfo.IME_ACTION_DONE);
        dialogoPinAbierto = true;
        final AlertDialog d = new AlertDialog.Builder(this)
                .setTitle("PIN de administración")
                .setView(campo)
                .setPositiveButton("Entrar", (x, w) -> comprobarPin(campo.getText().toString()))
                .setNegativeButton("Cancelar", null)
                .setOnDismissListener(x -> {
                    dialogoPinAbierto = false;
                    aplicarInmersivo();
                })
                .create();
        // OK del teclado en pantalla o del mando confirma sin buscar el botón.
        campo.setOnEditorActionListener((v, accion, ev) -> {
            comprobarPin(campo.getText().toString());
            d.dismiss();
            return true;
        });
        d.show();
        campo.requestFocus();
    }

    private void comprobarPin(String intentoPin) {
        String hash = ajustes.pinHash();
        sondeos.execute(() -> {
            boolean ok = Pin.verificar(intentoPin, hash);
            ui.post(() -> resultadoPin(ok));
        });
    }

    private void resultadoPin(boolean ok) {
        if (ok) {
            ajustes.poner("pin_fallos", "0");
            ajustes.poner("pin_hasta", "0");
        } else {
            int fallos = ajustes.fallosPin() + 1;
            ajustes.poner("pin_fallos", Integer.toString(fallos));
            ajustes.poner("pin_hasta", Long.toString(System.currentTimeMillis() + Pin.esperaTrasFallosMs(fallos)));
            Toast.makeText(this, "PIN incorrecto", Toast.LENGTH_SHORT).show();
        }
        try {
            ajustes.guardar();
        } catch (IOException ignorado) {
            // el límite sigue en memoria
        }
        if (ok) entrarAConfiguracion();
    }

    private void entrarAConfiguracion() {
        soltarPantalla();
        abrirConfiguracion();
    }

    private void abrirConfiguracion() {
        startActivity(new Intent(this, ConfigActivity.class));
    }
}
