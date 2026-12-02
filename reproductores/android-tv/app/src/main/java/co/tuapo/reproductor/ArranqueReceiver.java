package co.tuapo.reproductor;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Abre el reproductor al encender. En Android 10+ el sistema puede impedir abrir una actividad
 * desde segundo plano: solo pasa con el permiso de superposición concedido o siendo el launcher
 * por defecto (ver README). Esto solo se confirma en el equipo real.
 */
public class ArranqueReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String accion = intent.getAction();
        if (accion == null || !(accion.equals(Intent.ACTION_BOOT_COMPLETED) || accion.endsWith(".QUICKBOOT_POWERON"))) {
            return;
        }
        if (!Ajustes.cargar(context).arranqueAutomatico()) return;
        Intent abrir = new Intent(context, MainActivity.class);
        abrir.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(abrir);
    }
}
