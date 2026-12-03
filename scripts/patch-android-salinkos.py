# Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
# Wires SA LINK OS into the Android project (see scripts/setup-salinkos.sh):
#   app/build.gradle  builds android-src/salinkos/cpp with CMake, for 64-bit and 32-bit ARM and x86_64
#                     (the emulator cores are 64-bit ARM only; other phones get the app without them),
#                     and packs native libraries compressed so the download stays smaller
#   AndroidManifest   the game screen (SaLinkOsActivity) in its own ":os" process
import os, re, sys

app = sys.argv[1]
sdk = os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT') or ''

def newest(folder, prefer=None):
    try:
        vs = sorted(os.listdir(folder), key=lambda v: [int(x) if x.isdigit() else 0 for x in re.split(r'[.-]', v)])
    except OSError:
        return None
    if prefer and prefer in vs:
        return prefer
    return vs[-1] if vs else None

ndk = newest(os.path.join(sdk, 'ndk')) if sdk else None
cmake = newest(os.path.join(sdk, 'cmake'), '3.22.1') if sdk else None

gradle = os.path.join(app, 'build.gradle')
g = open(gradle, encoding='utf-8').read()
if 'externalNativeBuild' not in g:
    block = '\n    // SA LINK OS (android-src/salinkos)\n'
    if ndk:
        block += f'    ndkVersion "{ndk}"\n'
    block += '    externalNativeBuild {\n        cmake {\n            path "src/main/cpp/CMakeLists.txt"\n'
    if cmake:
        block += f'            version "{cmake}"\n'
    block += '        }\n    }\n'
    block += '    packagingOptions {\n        jniLibs {\n            useLegacyPackaging true\n        }\n    }\n'
    # Every build is signed with the same key (signing/debug.keystore), so a new version installs over the
    # old one and the app can update itself. Without this the build tools made up a new key each time.
    block += (
        '    signingConfigs {\n'
        '        salink {\n'
        '            storeFile rootProject.file("../signing/debug.keystore")\n'
        '            storePassword "android"\n'
        '            keyAlias "androiddebugkey"\n'
        '            keyPassword "android"\n'
        '        }\n'
        '    }\n'
        '    buildTypes {\n'
        '        debug {\n'
        '            signingConfig signingConfigs.salink\n'
        '        }\n'
        '    }\n')
    g, n = re.subn(r'(^android\s*\{[^\n]*\n)', lambda m: m.group(1) + block, g, count=1, flags=re.M)
    if not n:
        sys.exit('build.gradle: no android { block')
    g, n = re.subn(r'(defaultConfig\s*\{[^\n]*\n)', lambda m: m.group(1) + "        ndk {\n            abiFilters 'arm64-v8a', 'armeabi-v7a', 'x86_64'\n        }\n", g, count=1)
    if not n:
        sys.exit('build.gradle: no defaultConfig { block')
    open(gradle, 'w', encoding='utf-8').write(g)
print(f'build.gradle: CMake {cmake or "default"}, NDK {ndk or "default"}')

manifest = os.path.join(app, 'src', 'main', 'AndroidManifest.xml')
m = open(manifest, encoding='utf-8').read()
if 'SaLinkOsActivity' not in m:
    activity = '''
        <!-- SA LINK OS: games play here, in a process of their own -->
        <activity
            android:name=".SaLinkOsActivity"
            android:process=":os"
            android:exported="false"
            android:theme="@android:style/Theme.Black.NoTitleBar.Fullscreen"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|uiMode|navigation|density"
            android:hardwareAccelerated="true" />
'''
    m, n = re.subn(r'(\s*</application>)', lambda x: activity + x.group(1), m, count=1)
    if not n:
        sys.exit('AndroidManifest.xml: no </application>')
    open(manifest, 'w', encoding='utf-8').write(m)
# SA LINK OS reads games by their path in the phone's storage (also the track files next to a .gdi or .cue),
# which Android allows only with "All files access" (Android 11+) or storage access (older versions)
perms = ['<uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />',
         '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
         # updates install from inside the app (android-src/AppUpdatePlugin.java); from Android 12 on,
         # later updates can install without asking again
         '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
         '<uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION" />']
m = open(manifest, encoding='utf-8').read()
add = ''.join('    ' + p + '\n' for p in perms if p.split('"')[1] not in m)
if add:
    m = re.sub(r'(\s*)<application', lambda x: '\n' + add + '\n    <application', m, count=1)
    open(manifest, 'w', encoding='utf-8').write(m)
print('manifest: SaLinkOsActivity in process :os, storage and update permissions')
