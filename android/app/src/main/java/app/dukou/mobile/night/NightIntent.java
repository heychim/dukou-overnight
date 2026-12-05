package app.dukou.mobile.night;

import java.util.regex.Pattern;

public final class NightIntent {
    private static final Pattern REQUEST = Pattern.compile("你(在吗|还在|听得见|听我|能|可以|陪|醒|知道|觉得|睡了)|陪(陪)?我|帮(帮)?我|能不能|怎么(办|了|回事)|我(想喝|想和你|想跟你|想聊|想问|需要你|睡不着|醒了|难受|好害怕|起床了)|跟我说|告诉我|几点了|说句话|早上好");
    private static final Pattern ADDRESS = Pattern.compile("你|咱们|我们|有空吗|听见吗|在不在|在吗|晚安|早安");
    private static String words(String value) {
        return value==null?"":value.replaceAll("[\\p{P}\\s]+", "");
    }
    public static boolean addressed(String text,String keyword,String previous,double confidence) {
        String current=words(text),name=words(keyword),prior=words(previous);
        if(current.isEmpty() || confidence<.58)return false;
        if(REQUEST.matcher(current).find())return true;
        boolean named=!name.isEmpty() && current.startsWith(name);
        if(named && current.equals(name) && confidence>=.75)return true;
        if(named && ADDRESS.matcher(current.substring(name.length())).find())return true;
        if(named && !name.isEmpty() && prior.equals(name) && confidence>=.75)return true;
        boolean continuing=!prior.isEmpty() && (ADDRESS.matcher(prior).find() || !name.isEmpty()&&prior.equals(name));
        return continuing && ADDRESS.matcher(current).find() && current.length()>=3;
    }
    private NightIntent() {}
}
