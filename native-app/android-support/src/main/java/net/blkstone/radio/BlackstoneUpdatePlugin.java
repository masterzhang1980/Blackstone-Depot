package net.blkstone.radio;

import android.content.*;
import android.content.pm.PackageManager;
import android.net.*;
import android.os.*;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.*;
import java.security.cert.CertificateFactory;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name="BlackstoneUpdate")
public class BlackstoneUpdatePlugin extends Plugin {
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("signed-ui",Context.MODE_PRIVATE);}
    private static File ui(Context c,int code){return new File(c.getNoBackupFilesDir(),"radio-ui-"+code);}
    private static void remove(File f){File[] children=f.listFiles();if(children!=null) for(File child:children)remove(child);f.delete();}
    @SuppressWarnings("deprecation") private static int installed(Context c){
        try{return c.getPackageManager().getPackageInfo(c.getPackageName(),0).versionCode;}
        catch(Exception e){throw new IllegalStateException(e);}
    }
    static synchronized int selectInterface(MainActivity a, Bridge.Builder builder){
        SharedPreferences p=prefs(a); int base=installed(a);
        if(p.getInt("base",0)!=base) p.edit().clear().putInt("base",base).commit();
        int good=p.getInt("good",base), next=p.getInt("next",0), trial=p.getInt("trial",0);
        if(trial>0) p.edit().remove("trial").putInt("failed",trial).commit();
        int selected=good;
        if(next>good && next!=trial && new File(ui(a,next),"index.html").isFile() && p.edit().remove("next").putInt("trial",next).commit()) {
            selected=next;
            new Handler(Looper.getMainLooper()).postDelayed(()->{
                if(!a.isFinishing()&&!a.isDestroyed()&&p.getInt("trial",0)==next) a.recreate();
            },30000);
        }
        if(selected>base && new File(ui(a,selected),"index.html").isFile()) {
            builder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH,ui(a,selected).getAbsolutePath()));
        } else selected=base;
        return selected;
    }
    @PluginMethod public void ready(PluginCall call){
        MainActivity a=(MainActivity)getActivity(); int running=a.interfaceBuild;
        SharedPreferences p=prefs(a);
        if(running>0 && p.getInt("trial",0)==running) p.edit().putInt("good",running).remove("trial").commit();
        Context c=getContext().getApplicationContext();
        worker.execute(()->{
            File[] dirs=c.getNoBackupFilesDir().listFiles(); if(dirs==null)return;
            for(File f:dirs) if(f.getName().matches("radio-ui-[0-9]+") && !f.equals(ui(c,running)) && !f.equals(ui(c,p.getInt("next",0))) && !f.equals(ui(c,p.getInt("good",0))) && !f.equals(ui(c,p.getInt("trial",0)))) remove(f);
        });
        call.resolve();
    }
    @SuppressWarnings("deprecation") private static UpdateTicket ticket(Context c,PluginCall call)throws Exception {
        var identity=c.getPackageManager().getPackageInfo(c.getPackageName(),PackageManager.GET_SIGNATURES).signatures;
        if(identity==null||identity.length!=1)throw new SecurityException();
        var cert=CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(identity[0].toByteArray()));
        return new UpdateTicket(call.getString("version",""),call.getInt("versionCode",0),call.getInt("uiMinBuild",0),call.getInt("bytes",0),call.getString("sha256",""),Base64.decode(call.getString("updateSignature",""),Base64.DEFAULT),cert.getPublicKey());
    }
    private static void fetch(UpdateTicket t,File dest)throws Exception {
        var url=new URL("https://blkstone.net/downloads/blackstone-"+t.version+"-android.apk");
        HttpsURLConnection conn=(HttpsURLConnection)url.openConnection();
        conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(12000);conn.setReadTimeout(25000);conn.setUseCaches(false);
        File tmp=new File(dest.getParentFile(),"radio-update.part");
        try {
            if(conn.getResponseCode()!=200 || conn.getContentLengthLong()!=t.size)throw new IOException("Invalid response");
            try(InputStream in=conn.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                int total=0;byte[] buf=new byte[32768];
                for(int n;(n=in.read(buf))!=-1;){if((total+=n)>t.size)throw new IOException();out.write(buf,0,n);}
            }
            if(!t.verify(tmp)||!tmp.renameTo(dest))throw new IOException("Download verification failed");
        } finally {conn.disconnect();tmp.delete();}
    }
    private static void result(PluginCall call,String status){JSObject data=new JSObject();data.put("status",status);call.resolve(data);}
    @PluginMethod public void stage(PluginCall call){
        Context c=getContext().getApplicationContext();MainActivity a=(MainActivity)getActivity();
        worker.execute(()->{
            try {
                UpdateTicket t=ticket(c,call);int base=installed(c);SharedPreferences p=prefs(c);
                boolean requested=call.getBoolean("install",false);
                if(t.build<=base || t.build<=a.interfaceBuild){result(call,"current");return;}
                if(t.build<p.getInt("max",0))throw new SecurityException();
                p.edit().putInt("max",t.build).commit();
                boolean compatible=base>=t.minimum && p.getInt("failed",0)!=t.build;
                if(compatible&&p.getInt("next",0)==t.build&&ui(c,t.build).isDirectory()){result(call,"staged");return;}
                File apk=new File(c.getCacheDir(),"radio-update.apk");
                if(!t.verify(apk)) {
                    ConnectivityManager net=(ConnectivityManager)c.getSystemService(Context.CONNECTIVITY_SERVICE);
                    if(!requested && (net==null||net.isActiveNetworkMetered())){result(call,"metered");return;}
                    fetch(t,apk);
                }
                if(compatible){
                    File dest=ui(c,t.build);File tmp=ui(c,0);remove(tmp);
                    try {
                        t.extract(apk,tmp);
                        if(dest.exists())remove(dest);
                        if(!tmp.renameTo(dest)||!p.edit().putInt("next",t.build).commit())throw new IOException();
                    }finally{remove(tmp);}
                    apk.delete();result(call,"staged");return;
                }
                if(!requested){result(call,"downloaded");return;}
                a.runOnUiThread(()->{
                    try {
                        if(a.isFinishing()||a.isDestroyed()||!a.hasWindowFocus())throw new IllegalStateException();
                        if(Build.VERSION.SDK_INT>=26&&!c.getPackageManager().canRequestPackageInstalls()){
                            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+c.getPackageName())));result(call,"permission");return;
                        }
                        Uri uri=FileProvider.getUriForFile(c,c.getPackageName()+".fileprovider",apk);
                        a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                        result(call,"installer");
                    }catch(Exception e){call.reject("Android installer unavailable");}
                });
            }catch(Exception e){call.reject("Could not verify or prepare the update");}
        });
    }
    @PluginMethod public void openDownload(PluginCall call) {
        String url=call.getString("url","");
        if(!url.matches("https://blkstone\\.net/downloads/blackstone-v[0-9]+\\.[0-9]+-android\\.apk")){call.reject("Invalid official download URL");return;}
        try{getActivity().startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));call.resolve();}
        catch(Exception error){call.reject("Unable to open the download browser");}
    }
}
