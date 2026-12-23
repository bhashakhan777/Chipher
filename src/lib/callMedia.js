export function getCallMediaConstraints(callType = "audio") {
  if (callType === "audio") return { audio: true, video: false };
  if (callType === "video") return { audio: true, video: { facingMode: { ideal: "user" } } };
  throw new Error("Call type must be audio or video.");
}

export async function acquireCallMedia(mediaDevices, callType = "audio") {
  if (!mediaDevices?.getUserMedia) {
    throw new Error("Camera and microphone access is unavailable in this browser. Use HTTPS or localhost and try again.");
  }
  const constraints = getCallMediaConstraints(callType);
  try {
    return await mediaDevices.getUserMedia(constraints);
  } catch (error) {
    if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError" || error?.name === "SecurityError") {
      const device = callType === "video" ? "Camera and microphone" : "Microphone";
      throw new Error(`${device} permission was denied. Allow access in browser settings, then try again.`);
    }
    if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
      throw new Error(callType === "video" ? "A camera or microphone was not found on this device." : "No microphone was found on this device.");
    }
    if (error?.name === "OverconstrainedError" && callType === "video") {
      try { return await mediaDevices.getUserMedia({ audio: true, video: true }); }
      catch (fallbackError) {
        if (fallbackError?.name === "NotAllowedError" || fallbackError?.name === "PermissionDeniedError") {
          throw new Error("Camera and microphone permission was denied. Allow access in browser settings, then try again.");
        }
        if (fallbackError?.name === "NotFoundError" || fallbackError?.name === "DevicesNotFoundError") {
          throw new Error("A camera or microphone was not found on this device.");
        }
        throw new Error(fallbackError?.message || "Could not access the camera and microphone.");
      }
    }
    throw new Error(error?.message || (callType === "video" ? "Could not access the camera and microphone." : "Could not access the microphone."));
  }
}

export function setCameraTrackEnabled(stream, enabled) {
  const tracks = stream?.getVideoTracks?.() || [];
  tracks.forEach((track) => { track.enabled = Boolean(enabled); });
  return tracks.length > 0;
}

export function addLocalTracksToPeer(peer, stream) {
  const tracks = stream?.getTracks?.() || [];
  tracks.forEach((track) => peer.addTrack(track, stream));
  return tracks.length;
}

export function addRemoteTrackToStream(stream, track) {
  if (stream && track && !stream.getTracks().some((remoteTrack) => remoteTrack.id === track.id)) stream.addTrack(track);
  return stream;
}

export async function attachMutedLocalPreview(videoElement, stream) {
  if (!videoElement) throw new Error("A local video element is required to attach the preview.");
  videoElement.muted = true;
  videoElement.autoplay = true;
  videoElement.playsInline = true;
  videoElement.srcObject = stream || null;
  if (stream && typeof videoElement.play === "function") await videoElement.play();
}

export function stopMediaTracks(stream) {
  stream?.getTracks?.().forEach((track) => track.stop());
}

export async function switchCameraTrack({ stream, peer, mediaDevices, facingMode = "user" }) {
  const currentTrack = stream?.getVideoTracks?.()[0];
  if (!currentTrack) throw new Error("This call has no active camera track.");
  const targetFacingMode = facingMode === "environment" ? "user" : "environment";

  if (typeof currentTrack.applyConstraints === "function") {
    try {
      await currentTrack.applyConstraints({ facingMode: { exact: targetFacingMode } });
      return { track: currentTrack, facingMode: targetFacingMode };
    } catch {
      // Some WebViews cannot switch the active camera with track constraints.
    }
  }

  if (!mediaDevices?.enumerateDevices || !mediaDevices?.getUserMedia) {
    throw new Error("Switching cameras is not supported on this device.");
  }

  let videoInputs;
  try {
    videoInputs = (await mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput");
  } catch {
    throw new Error("Could not detect the available cameras.");
  }
  const currentDeviceId = currentTrack.getSettings?.().deviceId;
  const nextDevice = videoInputs.find((device) => device.deviceId && device.deviceId !== currentDeviceId);
  if (!nextDevice) throw new Error("No other camera is available on this device.");

  let replacementStream;
  try {
    replacementStream = await mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: nextDevice.deviceId } } });
  } catch (error) {
    if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
      throw new Error("Camera permission was denied. Allow camera access in browser settings, then try again.");
    }
    throw new Error(error?.message || "Could not switch to the other camera.");
  }

  const replacementTrack = replacementStream.getVideoTracks()[0];
  const sender = peer?.getSenders?.().find((candidate) => candidate.track === currentTrack || candidate.track?.kind === "video");
  if (!replacementTrack || !sender || typeof sender.replaceTrack !== "function") {
    stopMediaTracks(replacementStream);
    throw new Error("This device could not switch the active camera.");
  }

  replacementTrack.enabled = currentTrack.enabled;
  try {
    await sender.replaceTrack(replacementTrack);
  } catch (error) {
    stopMediaTracks(replacementStream);
    throw new Error(error?.message || "Could not switch to the other camera.");
  }

  stream.removeTrack(currentTrack);
  stream.addTrack(replacementTrack);
  currentTrack.stop();
  return { track: replacementTrack, facingMode: targetFacingMode };
}
