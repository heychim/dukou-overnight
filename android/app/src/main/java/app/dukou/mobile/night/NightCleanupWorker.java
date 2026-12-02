package app.dukou.mobile.night;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.*;
import java.util.concurrent.TimeUnit;

/** Local candidate expiry never touches chat/collection-owned copies and never opens the mic. */
public final class NightCleanupWorker extends Worker {
    public NightCleanupWorker(@NonNull Context context,@NonNull WorkerParameters params){super(context,params);}
    public static void schedule(Context c){
        WorkManager.getInstance(c).enqueueUniquePeriodicWork("night_clip_expiry",ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(NightCleanupWorker.class,12,TimeUnit.HOURS).build());
    }
    @Override public Result doWork(){
        Context c=getApplicationContext();
        for(String id:NightJournal.ids(c)){
            try(NightJournal j=new NightJournal(c,id)){j.expire();}
            catch(RuntimeException error){return Result.retry();}
        }
        return Result.success();
    }
}
