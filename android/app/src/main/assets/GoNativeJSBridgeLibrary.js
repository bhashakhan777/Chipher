// this function accepts a callback function as params.callback that will be called with the command results
// if a callback is not provided it returns a promise that will resolve with the command results
function addCommandCallback(command, params, persistCallback) {
    if(params?.callback || params?.callbackFunction || params?.statuscallback){
        // execute command with provided callback function
        addCommand(command, params, persistCallback);
    } else {
        // create a temporary function and return a promise that executes command
        var tempFunctionName = '_median_temp_' + Math.random().toString(36).slice(2);
        if(!params) params = {};
        params.callback = tempFunctionName;
        return new Promise(function(resolve, reject) {
            // declare a temporary function
            window[tempFunctionName] = function(data) {
                if (data?.error) {
                    reject(data.error);
                } else {
                    resolve(data);
                }
                delete window[tempFunctionName];
            }
            // execute command
            addCommand(command, params);
        });
    }
}

function addCallbackFunction(callbackFunction, persistCallback){
    var callbackName;
    if(typeof callbackFunction === 'string'){
        callbackName = callbackFunction;
    } else {
        callbackName = '_median_temp_' + Math.random().toString(36).slice(2);
        window[callbackName] = function(...args) {
            callbackFunction.apply(null, args);
            if(!persistCallback){ // if callback is used just once
                delete window[callbackName];
            }
        }
    }
    return callbackName;
}

function addCommand(command, params, persistCallback){
    var data = undefined;
    if(params) {
        var commandObject = {};
        if(params.callback && typeof params.callback === 'function'){
            params.callback = addCallbackFunction(params.callback, persistCallback);
        }
        if(params.callbackFunction && typeof params.callbackFunction === 'function'){
            params.callbackFunction = addCallbackFunction(params.callbackFunction, persistCallback);
        }
        if(params.statuscallback && typeof params.statuscallback === 'function'){
            params.statuscallback = addCallbackFunction(params.statuscallback, persistCallback);
        }
        commandObject.medianCommand = command;
        commandObject.data = params;
        data = JSON.stringify(commandObject);
    } else data = command;

    JSBridge.postMessage(data);
}

///////////////////////////////
////    General Commands   ////
///////////////////////////////

var median = {};

// backward compatibility for GoNative
var gonative = median;

// to be modified as required
median.nativebridge = {
    custom: function (params){
        addCommand("median://nativebridge/custom", params);
    },
    multi: function (params){
        addCommand("median://nativebridge/multi", params);
    }
};

median.registration = {
    send: function(customData){
        var params = {customData: customData};
        addCommand("median://registration/send", params);
    }
};

median.sidebar = {
    setItems: function (params){
        addCommand("median://sidebar/setItems", params);
    },
    getItems: function (params){
        return addCommandCallback("median://sidebar/getItems", params);
    }
};

median.tabNavigation = {
    selectTab: function (tabIndex){
        addCommand("median://tabs/select/" + tabIndex);
    },
    deselect: function (){
        addCommand("median://tabs/deselect");
    },
    setTabs: function (tabsObject){
        var params = {tabs: tabsObject};
        addCommand("median://tabs/setTabs", params);
    }
};

median.share = {
    sharePage: function (params){
        addCommand("median://share/sharePage", params);
    },
    downloadFile: function (params){
        return addCommandCallback("median://share/downloadFile", params);
    },
    downloadImage: function(params){
        return addCommandCallback("median://share/downloadImage", params);
    }
};

// CHiPER encrypted PNG saving. The Blob is streamed to Android by the native
// blob writer so large images do not need to be serialized into one Base64 string.
median.chiper = {
    saveEncryptedImage: function(params) {
        if (!params || !(params.image instanceof Blob)) {
            return Promise.reject({ success: false, error: 'Expected an encrypted PNG Blob.' });
        }
        if (params.mimeType !== 'image/png' || !/^CHiPER_\d{8}_\d{6}\.png$/.test(params.filename || '')) {
            return Promise.reject({ success: false, error: 'Invalid encrypted PNG metadata.' });
        }

        var blobUrl = URL.createObjectURL(params.image);
        var timeoutId;
        var saveRequest = addCommandCallback('median://chiper/saveEncryptedImage', {
            url: blobUrl,
            filename: params.filename,
            mimeType: params.mimeType
        });
        var timeout = new Promise(function(resolve, reject) {
            timeoutId = setTimeout(function() {
                reject({ error: 'Android did not confirm the image save within 2 minutes.' });
            }, 120000);
        });
        return Promise.race([saveRequest, timeout]).finally(function() {
            clearTimeout(timeoutId);
            URL.revokeObjectURL(blobUrl);
        });
    }
};

median.camera = {
    setCaptureQuality: function (value){
        var params = {quality: value};
        addCommand("median://camera/setCaptureQuality", params);
    },
    saveToGallery: function (value){
        var params = {saveToGallery: value};
        addCommand("median://camera/saveToGallery", params);
    }
};

median.open = {
    appSettings: function (){
        addCommand("median://open/app-settings");
    }
};

median.webview = {
    clearCache: function(){
        addCommand("median://webview/clearCache");
    },
    clearCookies: function(){
        addCommand("median://webview/clearCookies");
    },
    reload: function (){
        addCommand("median://webview/reload");
    },
    setZoom: function(scale){
        return addCommandCallback("median://webview/setZoom", { scale });
    },
    getZoom: function(params){
        return addCommandCallback("median://webview/getZoom", params);
    }
};

median.config = {
    set: function(params){
        addCommand("median://config/set", params);
    }
};

median.navigationTitles = {
    set: function (parameters){
        var params = {
            persist: parameters.persist,
            data: parameters
        };
        addCommand("median://navigationTitles/set", params);
    },
    setCurrent: function (params){
        addCommand("median://navigationTitles/setCurrent", params);
    },
    revert: function(){
        addCommand("median://navigationTitles/set?persist=true");
    }
};

median.navigation = {
    setTitleImage: function(params){
        if (params && typeof Blob !== 'undefined' && params.image instanceof Blob) {
            return new Promise(function(resolve, reject) {
                var reader = new FileReader();
                reader.onload = function() {
                    var p = Object.assign({}, params, {image: reader.result});
                    Promise.resolve(addCommandCallback("median://navigation/setTitleImage", p)).then(resolve, reject);
                };
                reader.onerror = function() { reject(reader.error); };
                reader.readAsDataURL(params.image);
            });
        }
        return addCommandCallback("median://navigation/setTitleImage", params);
    },
    resetTitleImage: function(params){
        return addCommandCallback("median://navigation/resetTitleImage", params);
    },
    setInstances: function(params){
        return addCommandCallback("median://navigation/setInstances", params);
    },
    setInstance: function(params){
        return addCommandCallback("median://navigation/setInstance", params);
    },
    resetInstances: function(params){
        return addCommandCallback("median://navigation/resetInstances", params);
    },
    getInstance: function(params){
        return addCommandCallback("median://navigation/getInstance", params);
    },
    getInstances: function(params){
        return addCommandCallback("median://navigation/getInstances", params);
    },
    setTopItems: function(params){
        return addCommandCallback("median://navigation/setTopItems", params);
    },
    getTopItems: function(params){
        return addCommandCallback("median://navigation/getTopItems", params);
    },
    updateTopItem: function(params){
        return addCommandCallback("median://navigation/updateTopItem", params);
    },
    resetTopItems: function(params){
        return addCommandCallback("median://navigation/resetTopItems", params);
    },
    setTopNavBarColor: function(params){
        return addCommandCallback("median://navigation/setTopNavBarColor", params);
    },
    resetTopNavBarColor: function(params){
        return addCommandCallback("median://navigation/resetTopNavBarColor", params);
    },
    setBottomItems: function(params){
        return addCommandCallback("median://navigation/setBottomItems", params);
    },
    getBottomItems: function(params){
        return addCommandCallback("median://navigation/getBottomItems", params);
    },
    updateBottomItem: function(params){
        return addCommandCallback("median://navigation/updateBottomItem", params);
    },
    resetBottomItems: function(params){
        return addCommandCallback("median://navigation/resetBottomItems", params);
    }
};

median.navigationLevels = {
    set: function (parameters){
        var params = {
            persist: parameters.persist,
            data: parameters
        };
        addCommand("median://navigationLevels/set", params);
    },
    setCurrent: function(params){
        addCommand("median://navigationLevels/set", params);
    },
    revert: function(){
        addCommand("median://navigationLevels/set?persist=true");
    }
};

median.statusbar = {
    set: function (params){
        addCommand("median://statusbar/set", params);
    }
};

median.systemNavBar = {
    set: function (params){
        addCommand("median://systemNavBar/set", params);
    }
};

median.systemBars = {
    set: function (params){
        addCommand("median://systemBars/set", params);
    }
};

median.screen = {
    setBrightness: function(data){
        var params = data;
        if(typeof params === 'number'){
            params = {brightness: data};
        }
        addCommand("median://screen/setBrightness", params);
    },
    setColorScheme: function(mode) {
        var params = {mode: mode};
        addCommand("median://screen/setColorScheme", params);
    },
    resetColorScheme: function() {
        addCommand("median://screen/resetColorScheme");
    },
    setMode: function(params) {
        if (params.mode) {
            addCommand("median://screen/setMode", params);
        }
    },
    keepScreenOn: function(params){
        addCommand("median://screen/keepScreenOn", params);
    },
    keepScreenNormal: function(){
        addCommand("median://screen/keepScreenNormal");
    }
};

median.navigationMaxWindows = {
    set: function (maxWindows, autoClose){
        var params = {
            data: maxWindows,
            autoClose: autoClose,
            persist: true
        };
        addCommand("median://navigationMaxWindows/set", params);
    },
    setCurrent: function(maxWindows, autoClose){
        var params = {data: maxWindows, autoClose: autoClose};
        addCommand("median://navigationMaxWindows/set", params);
    }
}

median.window = {
    open: function (urlString, mode) {
        var params = {url: urlString, mode};
        addCommand("median://window/open", params);
    },
    close: function () {
        addCommand("median://window/close");
    }
}

median.connectivity = {
    get: function (params){
        return addCommandCallback("median://connectivity/get", params);
    },
    subscribe: function (params){
        return addCommandCallback("median://connectivity/subscribe", params, true);
    },
    unsubscribe: function (){
        addCommand("median://connectivity/unsubscribe");
    }
};

median.run = {
    deviceInfo: function(){
        addCommand("median://run/median_device_info");
    }
};

median.deviceInfo = function(params){
    return addCommandCallback("median://run/median_device_info", params, true);
};

median.internalExternal = {
    set: function(params){
        addCommand("median://internalExternal/set", params);
    }
};

median.clipboard = {
    set: function(params){
        addCommand("median://clipboard/set", params);
    },
    get: function(params){
        return addCommandCallback("median://clipboard/get", params);
    }
};

median.keyboard = {
    info: function(params){
        return addCommandCallback("median://keyboard/info", params);
    },
    listen: function(callback){
        var params = {callback};
        addCommand("median://keyboard/listen", params);
    }
};

median.events = {
    subscribe: function(callbackName){
        var params = {callbackName};
        addCommand("median://events/subscribe", params);
    }
};

median.permissions = {
    status: function (permissions) {
        return addCommandCallback("median://permissions/status", { permissions });
    }
};

median.contextMenu = {
    setEnabled: function(enabled) {
        addCommand("median://contextMenu/setEnabled", {enabled});
    },
    setLinkActions: function(linkActions) {
        addCommand("median://contextMenu/setLinkActions", {linkActions});
    }
}

median.system = {
    exitApp: function() {
        addCommand("median://system/exitApp");
    }
}

//////////////////////////////////////
////   Webpage Helper Functions   ////
//////////////////////////////////////

function get_body_background_color_style() {
    let rgb = window.getComputedStyle(document.body, null).getPropertyValue('background-color');
    let sep = rgb.indexOf(",") > -1 ? "," : " ";
    rgb = rgb.substring(rgb.indexOf('(') + 1).split(")")[0].split(sep).map(function(x) { return x * 1; });
    if (rgb.length === 4) {
        rgb = rgb.map(function(x) { return parseInt(x * rgb[3]); });
    }
    let hex = '#' + rgb[0].toString(16).padStart(2, '0') + rgb[1].toString(16).padStart(2, '0') + rgb[2].toString(16).padStart(2, '0');
    let luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]; // per ITU-R BT.709
    let style = luma > 40 ? 'dark' : 'light';
    return { style: style, color: hex };
}

function median_match_statusbar_to_body_background_color() {
    let { style, color } = get_body_background_color_style();
    median.statusbar.set({ 'style': style, 'color': color });
}

function median_match_system_navbar_to_body_background_color() {
    let { style, color } = get_body_background_color_style();
    median.systemNavBar.set({ 'style': style, 'color': color });
}

function gonative_match_statusbar_to_body_background_color() {
    median_match_statusbar_to_body_background_color();
}

///////////////////////////////
////   Android Exclusive   ////
///////////////////////////////

median.android = {};

median.android.geoLocation = {
    promptLocationServices: function(){
        addCommand("median://geoLocation/promptLocationServices");
    },
    isLocationServicesEnabled: function(params) {
        return addCommandCallback("median://geoLocation/isLocationServicesEnabled", params);
    }
};

median.android.screen = {
    fullscreen: function(){
        addCommand("median://screen/fullscreen");
    },
    normal: function(){
        addCommand("median://screen/normal");
    },
    keepScreenOn: function(){
        addCommand("median://screen/keepScreenOn");
    },
    keepScreenNormal: function(){
        addCommand("median://screen/keepScreenNormal");
    }
};

median.android.audio = {
    requestFocus: function(enabled){
        var params = {enabled: enabled};
        addCommand("median://audio/requestFocus", params);
    }
};

median.android.swipeGestures = {
    enable: function() {
        addCommand("median://swipeGestures/enable");
    },
    disable: function() {
        addCommand("median://swipeGestures/disable");
    }
}
