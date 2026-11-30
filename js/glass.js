// Glass cards for the wallpaper, drawn with WebGL over the background picture.
//
// "glass" is a clear slab with rounded, lens-like edges: across the flat middle the background
// shows through almost untouched, while toward the rim the surface curves away and bends the
// light, so the picture there is drawn in from further inside (magnified and stretched along
// the edge), with a slight split of red and blue. A thin specular rim catches a light from the
// light above the picture (so it slides along the rim as the card moves), more faintly on the
// opposite edge, and a soft shadow lifts the card off the
// background. "frosted" is plain translucent glass: the background blurred under a tint.
//
// Every card is drawn as its own quad, so each pixel only works out the shape it belongs to.
// Positions are in picture pixels throughout; the output can be any size.

const VERTEX = `
attribute vec2 a_pos;
uniform vec2 u_size;
varying vec2 v_pos;
void main() {
  v_pos = a_pos;
  vec2 c = a_pos / u_size * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;

const COMMON = `
precision highp float;
uniform vec2 u_size;
uniform vec4 u_rect;
uniform float u_radius;
varying vec2 v_pos;
float sdRound(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

const BACKGROUND = `
precision highp float;
uniform sampler2D u_bg;
uniform vec2 u_size;
varying vec2 v_pos;
void main() {
  gl_FragColor = texture2D(u_bg, v_pos / u_size);
}`;

const SHADOW = `${COMMON}
uniform float u_spread;
uniform float u_strength;
void main() {
  vec2 hb = u_rect.zw * 0.5;
  float d = sdRound(v_pos - u_rect.xy - hb - vec2(0.0, u_spread * 0.3), hb, u_radius);
  float a = u_strength * (1.0 - smoothstep(-u_spread * 0.4, u_spread, d));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}`;

const GLASS = `${COMMON}
uniform sampler2D u_bg;
uniform sampler2D u_blur;
uniform float u_px;      // picture pixels per output pixel
uniform float u_mode;    // 1: glass, 0: frosted
uniform vec4 u_tint;     // color and strength
uniform float u_dark;    // 1 for dark glass
uniform vec2 u_light;    // where the light is, in picture pixels (above the picture)

vec3 backdrop(vec2 p, float frost) {
  vec2 uv = clamp(p / u_size, vec2(0.0), vec2(1.0));
  return mix(texture2D(u_bg, uv).rgb, texture2D(u_blur, uv).rgb, frost);
}

void main() {
  vec2 hb = u_rect.zw * 0.5;
  vec2 p = v_pos - u_rect.xy - hb;
  float d = sdRound(p, hb, u_radius);
  float alpha = clamp(0.5 - d / u_px, 0.0, 1.0);
  if (alpha <= 0.0) discard;

  // The outward direction of the edge nearest this point.
  float h = 0.75 * u_px;
  vec2 g = vec2(sdRound(p + vec2(h, 0.0), hb, u_radius) - sdRound(p - vec2(h, 0.0), hb, u_radius),
                sdRound(p + vec2(0.0, h), hb, u_radius) - sdRound(p - vec2(0.0, h), hb, u_radius));
  g /= max(length(g), 1e-5);
  float inside = max(-d, 0.0);
  float bevel = max(min(u_radius * 1.6, min(hb.x, hb.y) * 0.9), u_px);
  float t = clamp(1.0 - inside / bevel, 0.0, 1.0); // 1 at the rim, 0 where the slab is flat

  vec3 col;
  if (u_mode > 0.5) {
    // A rounded bevel: the slope, and so the bend, rises steeply toward the rim.
    float bend = bevel * 0.75 * (1.0 - sqrt(max(1.0 - t * t, 0.0)));
    vec2 o = -g * bend;
    // Clear at the rim, slightly frosted behind the text in the middle.
    float frost = 0.32 - 0.2 * t;
    col = vec3(backdrop(v_pos + o * 1.1, frost).r, backdrop(v_pos + o, frost).g, backdrop(v_pos + o * 0.9, frost).b);
    col = mix(col, u_tint.rgb, u_tint.a);
    // A light above the picture: a thin bright rim on the edges that face it, a fainter one
    // opposite, and a broad sheen down the lit bevel. Moving a card moves its highlights.
    vec2 light = normalize(u_light - v_pos);
    float facing = dot(g, light);
    float rim = exp(-inside / max(1.1 * u_px, bevel * 0.09));
    float spec = rim * (0.85 * pow(max(facing, 0.0), 1.5) + 0.45 * pow(max(-facing, 0.0), 2.0) + 0.14);
    spec += 0.12 * t * t * max(facing, 0.0);
    col += spec * mix(1.0, 0.75, u_dark);
    // The far side of the bevel is a little darker, which gives the slab its thickness.
    col *= 1.0 - 0.10 * t * t * max(-facing, 0.0);
  } else {
    col = mix(backdrop(v_pos, 1.0), u_tint.rgb, u_tint.a);
    col += 0.16 * exp(-inside / max(1.0 * u_px, 1.0));
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}`;

function compile(gl, vs, fs) {
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
    gl.attachShader(program, sh);
  }
  gl.bindAttribLocation(program, 0, "a_pos");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "link");
  const uniforms = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function texture(gl, source) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

// Returns null where WebGL is not available.
export function createGlass() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl) return null;
  let programs;
  try {
    programs = {
      background: compile(gl, VERTEX, BACKGROUND),
      shadow: compile(gl, VERTEX, SHADOW),
      glass: compile(gl, VERTEX, GLASS),
    };
  } catch {
    return null;
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  let bg = null;
  let blur = null;

  const quad = (x, y, w, h) => {
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x, y, x + w, y, x, y + h, x, y + h, x + w, y, x + w, y + h]), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };
  const use = ({ program, uniforms }, W, H) => {
    gl.useProgram(program);
    gl.uniform2f(uniforms.u_size, W, H);
    return uniforms;
  };

  return {
    // The background picture, and a blurred copy of it (any size; it is stretched over the
    // picture).
    setBackdrop(sharp, blurred) {
      if (bg) gl.deleteTexture(bg);
      if (blur) gl.deleteTexture(blur);
      bg = texture(gl, sharp);
      blur = texture(gl, blurred);
    },
    // Draws the background and the cards ({ x, y, w, h, r, tint: [r, g, b, a] }, in picture
    // pixels) at outW × outH and returns the canvas.
    render(outW, outH, W, H, cards, { mode = "glass", dark = false } = {}) {
      if (canvas.width !== outW || canvas.height !== outH) {
        canvas.width = outW;
        canvas.height = outH;
      }
      gl.viewport(0, 0, outW, outH);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bg);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blur);

      let u = use(programs.background, W, H);
      gl.uniform1i(u.u_bg, 0);
      quad(0, 0, W, H);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const px = W / outW;
      u = use(programs.shadow, W, H);
      for (const c of cards) {
        const spread = Math.max(c.r * 0.9, 4 * px);
        gl.uniform4f(u.u_rect, c.x, c.y, c.w, c.h);
        gl.uniform1f(u.u_radius, c.r);
        gl.uniform1f(u.u_spread, spread);
        gl.uniform1f(u.u_strength, mode === "glass" ? 0.16 : 0.1);
        quad(c.x - spread, c.y - spread, c.w + 2 * spread, c.h + 2.6 * spread);
      }

      u = use(programs.glass, W, H);
      gl.uniform1i(u.u_bg, 0);
      gl.uniform1i(u.u_blur, 1);
      gl.uniform1f(u.u_px, px);
      gl.uniform1f(u.u_mode, mode === "glass" ? 1 : 0);
      gl.uniform1f(u.u_dark, dark ? 1 : 0);
      gl.uniform2f(u.u_light, W * 0.2, -H * 0.3);
      for (const c of cards) {
        gl.uniform4f(u.u_rect, c.x, c.y, c.w, c.h);
        gl.uniform1f(u.u_radius, c.r);
        gl.uniform4f(u.u_tint, c.tint[0], c.tint[1], c.tint[2], c.tint[3]);
        quad(c.x - px, c.y - px, c.w + 2 * px, c.h + 2 * px);
      }
      return canvas;
    },
    destroy() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
