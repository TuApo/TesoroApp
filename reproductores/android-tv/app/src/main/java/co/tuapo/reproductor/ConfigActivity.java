package co.tuapo.reproductor;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.RadioGroup;
import android.widget.TextView;
import java.io.File;
import java.io.IOException;

/** Pantalla de configuración. No exportada: solo se llega desde MainActivity, tras el PIN. */
public class ConfigActivity extends Activity {
    private Ajustes ajustes;
    private EditText url, codigo, pin, cache;
    private RadioGroup modo, orientacion;
    private CheckBox arranque;
    private TextView error;
    private View bloqueKiosco;

    @Override
    protected void onCreate(Bundle guardado) {
        super.onCreate(guardado);
        setContentView(R.layout.activity_config);
        ajustes = Ajustes.cargar(this);
        url = findViewById(R.id.url);
        codigo = findViewById(R.id.codigo);
        pin = findViewById(R.id.pin);
        cache = findViewById(R.id.cache);
        modo = findViewById(R.id.modo);
        orientacion = findViewById(R.id.orientacion);
        arranque = findViewById(R.id.arranque);
        error = findViewById(R.id.error);
        bloqueKiosco = findViewById(R.id.bloque_kiosco);

        url.setText(ajustes.urlNodo().isEmpty() ? NodoUrl.POR_DEFECTO : ajustes.urlNodo());
        codigo.setText(ajustes.codigoKiosco());
        cache.setText(String.valueOf(ajustes.cacheMb()));
        arranque.setChecked(ajustes.arranqueAutomatico());
        modo.check(ajustes.esKiosco() ? R.id.modo_kiosco : R.id.modo_tv);
        String ori = ajustes.orientacion();
        orientacion.check(Ajustes.ORI_HORIZONTAL.equals(ori) ? R.id.ori_horizontal
                : Ajustes.ORI_VERTICAL.equals(ori) ? R.id.ori_vertical : R.id.ori_auto);
        modo.setOnCheckedChangeListener((g, id) -> refrescarBloqueKiosco());
        refrescarBloqueKiosco();

        ((TextView) findViewById(R.id.identidad)).setText("Versión " + BuildConfig.VERSION_NAME
                + " · Equipo " + Identidad.obtener(new File(getFilesDir(), "identidad.properties")));

        // Sin el permiso concedido, en Android 10+ el arranque automático puede no abrir la app.
        TextView aviso = findViewById(R.id.aviso_arranque);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !Settings.canDrawOverlays(this)) {
            aviso.setText("Android 10+: para abrir solo al encender, conceda la superposición con adb "
                    + "(ver README) o use esta app como launcher por defecto.");
        }
        findViewById(R.id.guardar).setOnClickListener(v -> guardar());
        url.requestFocus();
    }

    private void refrescarBloqueKiosco() {
        bloqueKiosco.setVisibility(modo.getCheckedRadioButtonId() == R.id.modo_kiosco ? View.VISIBLE : View.GONE);
    }

    private void guardar() {
        String u = url.getText().toString().trim();
        String fallo = NodoUrl.errorDe(u);
        if (fallo != null) { mostrar(fallo, url); return; }

        boolean kiosco = modo.getCheckedRadioButtonId() == R.id.modo_kiosco;
        String cod = codigo.getText().toString().trim();
        if (kiosco && !NodoUrl.codigoKioscoValido(cod)) {
            mostrar("Escriba el código del kiosco (letras, números, - o _).", codigo);
            return;
        }
        String nuevoPin = pin.getText().toString();
        if (!nuevoPin.isEmpty() && !Pin.formatoValido(nuevoPin)) {
            mostrar("El PIN debe tener de 4 a 8 dígitos.", pin);
            return;
        }
        if (kiosco && nuevoPin.isEmpty() && ajustes.pinHash() == null) {
            mostrar("El modo kiosco necesita un PIN de salida.", pin);
            return;
        }
        int mb;
        try {
            mb = Integer.parseInt(cache.getText().toString().trim());
        } catch (NumberFormatException e) {
            mb = -1;
        }
        if (mb < Ajustes.CACHE_MB_MINIMO) {
            mostrar("La caché debe ser de al menos " + Ajustes.CACHE_MB_MINIMO + " MB.", cache);
            return;
        }

        ajustes.poner("url_nodo", NodoUrl.validar(u).origen());
        ajustes.poner("modo", kiosco ? Ajustes.MODO_KIOSCO : Ajustes.MODO_TV);
        ajustes.poner("codigo_kiosco", cod);
        int ori = orientacion.getCheckedRadioButtonId();
        ajustes.poner("orientacion", ori == R.id.ori_horizontal ? Ajustes.ORI_HORIZONTAL
                : ori == R.id.ori_vertical ? Ajustes.ORI_VERTICAL : Ajustes.ORI_AUTO);
        ajustes.poner("cache_mb", Integer.toString(mb));
        ajustes.poner("arranque", Boolean.toString(arranque.isChecked()));
        if (!nuevoPin.isEmpty()) {
            ajustes.poner("pin_hash", Pin.crearHash(nuevoPin));
            ajustes.poner("pin_fallos", "0");
            ajustes.poner("pin_hasta", "0");
        }
        try {
            ajustes.guardar();
        } catch (IOException e) {
            mostrar("No se pudo guardar. Revise el almacenamiento del equipo.", null);
            return;
        }
        startActivity(new Intent(this, MainActivity.class));
        finish();
    }

    private void mostrar(String mensaje, View foco) {
        error.setText(mensaje);
        if (foco != null) foco.requestFocus();
    }
}
