# בניית האפליקציה (APK / AAB)

הבנייה נעשית במחשב, בלי חשבון Expo ובלי שירות ענן. `expo prebuild` יוצר את תיקיית `apps/mobile/android` (לא נשמרת ב-git, נוצרת מחדש בכל בנייה), ו-Gradle בונה ממנה.

## דרישות במחשב

- Node 22.13 ומעלה (דרישה של Expo SDK 58), ו-`npm install` בתיקיית הריפו.
- JDK 17, ו-`JAVA_HOME` מצביע עליו.
- Android SDK, ו-`ANDROID_HOME` מצביע עליו, ובתוכו CMake 4 ומעלה (Android Studio > SDK Manager > SDK Tools > CMake). סקריפט הבנייה בוחר אוטומטית את הגרסה החדשה ביותר.
- **ב-Windows: תמיכה בנתיבים ארוכים** (פעם אחת, ב-PowerShell כמנהל, ואז הפעלה מחדש של המחשב). בלי זה הבנייה נכשלת עם `Filename longer than 260 characters`:

  ```powershell
  New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force
  ```

## מפתח חתימה (פעם אחת)

מפתח החתימה מזהה אותך כמפתח של האפליקציה. **אסור שיגיע ל-git**, ואם הוא הולך לאיבוד אי אפשר לעדכן את האפליקציה שכבר מותקנת אצל אנשים.

1. יוצרים מפתח בתיקייה **מחוץ לריפו**:

   ```powershell
   keytool -genkeypair -v -storetype PKCS12 -keystore C:\keys\shavzak-upload.keystore -alias shavzak-upload -keyalg RSA -keysize 2048 -validity 10000
   ```

2. מוסיפים לקובץ `%USERPROFILE%\.gradle\gradle.properties` (קובץ אישי במחשב, לא בריפו):

   ```properties
   SHAVZAK_UPLOAD_STORE_FILE=C:/keys/shavzak-upload.keystore
   SHAVZAK_UPLOAD_STORE_PASSWORD=...
   SHAVZAK_UPLOAD_KEY_ALIAS=shavzak-upload
   SHAVZAK_UPLOAD_KEY_PASSWORD=...
   ```

3. מגבים את קובץ המפתח ואת הסיסמאות במקום בטוח (למשל מנהל סיסמאות), לא באותו מחשב בלבד.

## חיבור לשרת (לפני הבנייה)

כדי שהאפליקציה תסתנכרן ותפעיל את העוזר, ממלאים את `apps/mobile/.env` לפי [SUPABASE.md](SUPABASE.md) לפני הבנייה. בלי הקובץ נבנית אפליקציה שעובדת על המכשיר בלבד.

## בנייה

מתוך `apps/mobile`:

| פקודה | מה יוצא | למה |
| --- | --- | --- |
| `npm run build:apk` | `android/app/build/outputs/apk/release/app-release.apk` | שליחה והתקנה ישירה בטלפון |
| `npm run build:aab` | `android/app/build/outputs/bundle/release/app-release.aab` | העלאה ל-Google Play |
| `npm run build:apk:test` | APK חתום במפתח debug, רק לטלפונים מודרניים (arm64), מהיר יותר | בדיקה מקומית בלבד, לא להפצה |

בלי הגדרות המפתח, `build:apk` מייצר APK לא חתום שאי אפשר להתקין. זה מכוון, כדי שלא תצא בטעות גרסה חתומה במפתח הציבורי של debug.

בכל גרסה חדשה מעלים את `expo.android.versionCode` (מספר שלם) ואת `expo.version` ב-`apps/mobile/app.json`. טלפון לא מתקין עדכון עם `versionCode` שאינו גדול מהקודם.

## התקנה בטלפון

שולחים את קובץ ה-APK (וואטסאפ, מייל, כבל). בטלפון צריך לאשר "התקנה ממקורות לא ידועים" לאפליקציה שפותחת את הקובץ.

## לקראת חנות (Google Play)

- מזהה האפליקציה `com.shavzak.app` (ב-`app.json`) נקבע סופית בהעלאה הראשונה. אם רוצים מזהה אחר, משנים לפני כן.
- בהעלאה הראשונה בוחרים **Play App Signing**: גוגל שומרת את מפתח החתימה הסופי, והמפתח שלך משמש רק להעלאה. אם הוא אובד, אפשר לבקש מגוגל לאפס אותו.
- מה שכבר מוגדר בגרסת release: R8 (כיווץ והסתרת קוד), כיווץ משאבים, `allowBackup=false`, תעבורה מוצפנת בלבד (`usesCleartextTraffic=false`), וחסימת הרשאות שלא צריך (מיקרופון, חלון צף, אחסון חיצוני).
- אין באפליקציה מפתחות API או סודות. מפתח ה-AI יישב בשרת בלבד (שלב 4/5).

## הערה על הרשת

אם `npx expo install` או `expo prebuild` נכשלים עם `unable to get local issuer certificate`, הרשת חוסמת את התעודה של שרתי Expo. אפשר להריץ עם `EXPO_OFFLINE=1`, ולהתקין חבילות דרך npm עם הגרסה ש-Expo מצמיד ל-SDK (`node_modules/expo/bundledNativeModules.json`).
