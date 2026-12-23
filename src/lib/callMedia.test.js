import test from "node:test";
import assert from "node:assert/strict";
import {
  addLocalTracksToPeer,
  addRemoteTrackToStream,
  acquireCallMedia,
  attachMutedLocalPreview,
  getCallMediaConstraints,
  setCameraTrackEnabled,
  stopMediaTracks,
  switchCameraTrack,
} from "./callMedia.js";

function fakeTrack(kind, { enabled = true, deviceId = kind, applyConstraints } = {}) {
  return {
    kind,
    id: `${kind}-${deviceId}`,
    enabled,
    stopped: false,
    applyConstraints,
    getSettings: () => ({ deviceId }),
    stop() { this.stopped = true; },
  };
}

function fakeStream(tracks) {
  return {
    tracks: [...tracks],
    getTracks() { return this.tracks; },
    getAudioTracks() { return this.tracks.filter((track) => track.kind === "audio"); },
    getVideoTracks() { return this.tracks.filter((track) => track.kind === "video"); },
    addTrack(track) { this.tracks.push(track); },
    removeTrack(track) { this.tracks = this.tracks.filter((candidate) => candidate !== track); },
  };
}

test("audio calls request microphone with video explicitly disabled", () => {
  assert.deepEqual(getCallMediaConstraints("audio"), { audio: true, video: false });
});

test("video calls request camera and microphone with a front-camera preference", () => {
  assert.deepEqual(getCallMediaConstraints("video"), {
    audio: true,
    video: { facingMode: { ideal: "user" } },
  });
});

test("acquireCallMedia passes the audio-only constraints unchanged", async () => {
  let received;
  const expected = fakeStream([fakeTrack("audio")]);
  const result = await acquireCallMedia({ getUserMedia: async (constraints) => { received = constraints; return expected; } }, "audio");
  assert.deepEqual(received, { audio: true, video: false });
  assert.equal(result, expected);
});

test("audio and video tracks are both attached to the same peer connection", () => {
  const stream = fakeStream([fakeTrack("audio"), fakeTrack("video")]);
  const added = [];
  const peer = { addTrack: (track, source) => added.push({ track, source }) };
  assert.equal(addLocalTracksToPeer(peer, stream), 2);
  assert.deepEqual(added.map(({ track }) => track.kind), ["audio", "video"]);
  assert.ok(added.every(({ source }) => source === stream));
});

test("remote video/audio track merging avoids duplicate tracks", () => {
  const stream = fakeStream([]);
  const video = fakeTrack("video");
  assert.equal(addRemoteTrackToStream(stream, video), stream);
  addRemoteTrackToStream(stream, video);
  assert.deepEqual(stream.getTracks(), [video]);
});

test("video permission denial reports both requested device types", async () => {
  await assert.rejects(
    acquireCallMedia({ getUserMedia: async () => { throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); } }, "video"),
    /Camera and microphone permission was denied/,
  );
});

test("missing camera or microphone reports a useful video error", async () => {
  await assert.rejects(
    acquireCallMedia({ getUserMedia: async () => { throw Object.assign(new Error("missing"), { name: "NotFoundError" }); } }, "video"),
    /A camera or microphone was not found/,
  );
});

test("camera toggle only changes video track enabled state", () => {
  const audio = fakeTrack("audio");
  const video = fakeTrack("video");
  const stream = fakeStream([audio, video]);
  assert.equal(setCameraTrackEnabled(stream, false), true);
  assert.equal(video.enabled, false);
  assert.equal(audio.enabled, true);
  assert.equal(setCameraTrackEnabled(stream, true), true);
  assert.equal(video.enabled, true);
  assert.equal(setCameraTrackEnabled(fakeStream([audio]), false), false);
});

test("camera switching replaces the sender track and keeps its enabled state", async () => {
  const oldVideo = fakeTrack("video", { enabled: false, deviceId: "front" });
  const audio = fakeTrack("audio");
  const stream = fakeStream([audio, oldVideo]);
  const nextVideo = fakeTrack("video", { deviceId: "rear" });
  let replacement;
  const sender = { track: oldVideo, async replaceTrack(track) { replacement = track; this.track = track; } };
  const result = await switchCameraTrack({
    stream,
    peer: { getSenders: () => [sender] },
    mediaDevices: {
      enumerateDevices: async () => [
        { kind: "videoinput", deviceId: "front" },
        { kind: "videoinput", deviceId: "rear" },
      ],
      getUserMedia: async (constraints) => {
        assert.deepEqual(constraints, { audio: false, video: { deviceId: { exact: "rear" } } });
        return fakeStream([nextVideo]);
      },
    },
    facingMode: "user",
  });
  assert.equal(replacement, nextVideo);
  assert.equal(nextVideo.enabled, false);
  assert.equal(oldVideo.stopped, true);
  assert.deepEqual(stream.getVideoTracks(), [nextVideo]);
  assert.equal(result.facingMode, "environment");
});

test("camera tracks are stopped during media cleanup", () => {
  const audio = fakeTrack("audio");
  const video = fakeTrack("video");
  stopMediaTracks(fakeStream([audio, video]));
  assert.equal(audio.stopped, true);
  assert.equal(video.stopped, true);
});

test("local video preview is muted before playback", async () => {
  const stream = fakeStream([fakeTrack("audio"), fakeTrack("video")]);
  const preview = { muted: false, autoplay: false, playsInline: false, played: false, async play() { this.played = true; } };
  await attachMutedLocalPreview(preview, stream);
  assert.equal(preview.muted, true);
  assert.equal(preview.autoplay, true);
  assert.equal(preview.playsInline, true);
  assert.equal(preview.srcObject, stream);
  assert.equal(preview.played, true);
});
