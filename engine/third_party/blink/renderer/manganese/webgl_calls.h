// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Written by tools/webgl_calls.py. Included by webgl.cc alone.

extern "C" {
GLboolean emscripten_glIsBuffer(GLuint buffer);
GLboolean emscripten_glIsEnabled(GLenum cap);
GLboolean emscripten_glIsFramebuffer(GLuint framebuffer);
GLboolean emscripten_glIsProgram(GLuint program);
GLboolean emscripten_glIsQuery(GLuint id);
GLboolean emscripten_glIsRenderbuffer(GLuint renderbuffer);
GLboolean emscripten_glIsSampler(GLuint sampler);
GLboolean emscripten_glIsShader(GLuint shader);
GLboolean emscripten_glIsSync(GLsync sync);
GLboolean emscripten_glIsTexture(GLuint texture);
GLboolean emscripten_glIsTransformFeedback(GLuint transformfeedback);
GLboolean emscripten_glIsVertexArray(GLuint array);
GLenum emscripten_glCheckFramebufferStatus(GLenum target);
GLenum emscripten_glClientWaitSync(GLsync sync, GLbitfield flags, GLuint64 timeout);
GLenum emscripten_glGetError();
GLint emscripten_glGetAttribLocation(GLuint program, const char* name);
GLint emscripten_glGetFragDataLocation(GLuint program, const char* name);
GLint emscripten_glGetUniformLocation(GLuint program, const char* name);
GLsync emscripten_glFenceSync(GLenum condition, GLbitfield flags);
GLuint emscripten_glCreateProgram();
GLuint emscripten_glCreateShader(GLenum type);
GLuint emscripten_glGetUniformBlockIndex(GLuint program, const char* name);
const GLubyte* emscripten_glGetString(GLenum name);
const GLubyte* emscripten_glGetStringi(GLenum name, GLuint index);
void emscripten_glActiveTexture(GLenum texture);
void emscripten_glAttachShader(GLuint program, GLuint shader);
void emscripten_glBeginQuery(GLenum target, GLuint id);
void emscripten_glBeginTransformFeedback(GLenum primitivemode);
void emscripten_glBindAttribLocation(GLuint program, GLuint index, const char* name);
void emscripten_glBindBuffer(GLenum target, GLuint buffer);
void emscripten_glBindBufferBase(GLenum target, GLuint index, GLuint buffer);
void emscripten_glBindBufferRange(GLenum target, GLuint index, GLuint buffer, GLintptr offset, GLsizeiptr size);
void emscripten_glBindFramebuffer(GLenum target, GLuint framebuffer);
void emscripten_glBindRenderbuffer(GLenum target, GLuint renderbuffer);
void emscripten_glBindSampler(GLuint unit, GLuint sampler);
void emscripten_glBindTexture(GLenum target, GLuint texture);
void emscripten_glBindTransformFeedback(GLenum target, GLuint transformfeedback);
void emscripten_glBindVertexArray(GLuint array);
void emscripten_glBlendColor(GLclampf red, GLclampf green, GLclampf blue, GLclampf alpha);
void emscripten_glBlendEquation(GLenum mode);
void emscripten_glBlendEquationSeparate(GLenum modeRGB, GLenum modeAlpha);
void emscripten_glBlendFunc(GLenum sfactor, GLenum dfactor);
void emscripten_glBlendFuncSeparate(GLenum srcRGB, GLenum dstRGB, GLenum srcAlpha, GLenum dstAlpha);
void emscripten_glBlitFramebuffer(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter);
void emscripten_glBufferData(GLenum target, GLsizeiptr size, const void* data, GLenum usage);
void emscripten_glBufferSubData(GLenum target, GLintptr offset, GLsizeiptr size, const void* data);
void emscripten_glClear(GLbitfield mask);
void emscripten_glClearBufferfi(GLenum buffer, GLint drawbuffers, GLfloat depth, GLint stencil);
void emscripten_glClearBufferfv(GLenum buffer, GLint drawbuffers, const GLfloat* value);
void emscripten_glClearBufferiv(GLenum buffer, GLint drawbuffers, const GLint* value);
void emscripten_glClearBufferuiv(GLenum buffer, GLint drawbuffers, const GLuint* value);
void emscripten_glClearColor(GLclampf red, GLclampf green, GLclampf blue, GLclampf alpha);
void emscripten_glClearDepthf(GLclampf depth);
void emscripten_glClearStencil(GLint s);
void emscripten_glColorMask(GLboolean red, GLboolean green, GLboolean blue, GLboolean alpha);
void emscripten_glCompileShader(GLuint shader);
void emscripten_glCompressedTexImage2D(GLenum target, GLint level, GLenum internalformat, GLsizei width, GLsizei height, GLint border, GLsizei imageSize, const void* data);
void emscripten_glCompressedTexImage3D(GLenum target, GLint level, GLenum internalformat, GLsizei width, GLsizei height, GLsizei depth, GLint border, GLsizei imageSize, const void* data);
void emscripten_glCompressedTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLsizei imageSize, const void* data);
void emscripten_glCompressedTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLsizei width, GLsizei height, GLsizei depth, GLenum format, GLsizei imageSize, const void* data);
void emscripten_glCopyBufferSubData(GLenum readtarget, GLenum writetarget, GLintptr readoffset, GLintptr writeoffset, GLsizeiptr size);
void emscripten_glCopyTexImage2D(GLenum target, GLint level, GLenum internalformat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border);
void emscripten_glCopyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height);
void emscripten_glCopyTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLint x, GLint y, GLsizei width, GLsizei height);
void emscripten_glCullFace(GLenum mode);
void emscripten_glDeleteBuffers(GLsizei n, const GLuint* buffers);
void emscripten_glDeleteFramebuffers(GLsizei n, const GLuint* framebuffers);
void emscripten_glDeleteProgram(GLuint program);
void emscripten_glDeleteQueries(GLsizei n, const GLuint* queries);
void emscripten_glDeleteRenderbuffers(GLsizei n, const GLuint* renderbuffers);
void emscripten_glDeleteSamplers(GLsizei n, const GLuint* samplers);
void emscripten_glDeleteShader(GLuint shader);
void emscripten_glDeleteSync(GLsync sync);
void emscripten_glDeleteTextures(GLsizei n, const GLuint* textures);
void emscripten_glDeleteTransformFeedbacks(GLsizei n, const GLuint* ids);
void emscripten_glDeleteVertexArrays(GLsizei n, const GLuint* arrays);
void emscripten_glDepthFunc(GLenum func);
void emscripten_glDepthMask(GLboolean flag);
void emscripten_glDepthRangef(GLclampf zNear, GLclampf zFar);
void emscripten_glDetachShader(GLuint program, GLuint shader);
void emscripten_glDisable(GLenum cap);
void emscripten_glDisableVertexAttribArray(GLuint index);
void emscripten_glDrawArrays(GLenum mode, GLint first, GLsizei count);
void emscripten_glDrawArraysInstanced(GLenum mode, GLint first, GLsizei count, GLsizei primcount);
void emscripten_glDrawBuffers(GLsizei count, const GLenum* bufs);
void emscripten_glDrawElements(GLenum mode, GLsizei count, GLenum type, const void* indices);
void emscripten_glDrawElementsInstanced(GLenum mode, GLsizei count, GLenum type, const void* indices, GLsizei primcount);
void emscripten_glDrawRangeElements(GLenum mode, GLuint start, GLuint end, GLsizei count, GLenum type, const void* indices);
void emscripten_glEnable(GLenum cap);
void emscripten_glEnableVertexAttribArray(GLuint index);
void emscripten_glEndQuery(GLenum target);
void emscripten_glEndTransformFeedback();
void emscripten_glFinish();
void emscripten_glFlush();
void emscripten_glFramebufferRenderbuffer(GLenum target, GLenum attachment, GLenum renderbuffertarget, GLuint renderbuffer);
void emscripten_glFramebufferTexture2D(GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level);
void emscripten_glFramebufferTextureLayer(GLenum target, GLenum attachment, GLuint texture, GLint level, GLint layer);
void emscripten_glFrontFace(GLenum mode);
void emscripten_glGenBuffers(GLsizei n, GLuint* buffers);
void emscripten_glGenFramebuffers(GLsizei n, GLuint* framebuffers);
void emscripten_glGenQueries(GLsizei n, GLuint* queries);
void emscripten_glGenRenderbuffers(GLsizei n, GLuint* renderbuffers);
void emscripten_glGenSamplers(GLsizei n, GLuint* samplers);
void emscripten_glGenTextures(GLsizei n, GLuint* textures);
void emscripten_glGenTransformFeedbacks(GLsizei n, GLuint* ids);
void emscripten_glGenVertexArrays(GLsizei n, GLuint* arrays);
void emscripten_glGenerateMipmap(GLenum target);
void emscripten_glGetActiveAttrib(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLint* size, GLenum* type, char* name);
void emscripten_glGetActiveUniform(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLint* size, GLenum* type, char* name);
void emscripten_glGetActiveUniformBlockName(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, char* name);
void emscripten_glGetActiveUniformBlockiv(GLuint program, GLuint index, GLenum pname, GLint* params);
void emscripten_glGetActiveUniformsiv(GLuint program, GLsizei count, const GLuint* indices, GLenum pname, GLint* params);
void emscripten_glGetAttachedShaders(GLuint program, GLsizei maxcount, GLsizei* count, GLuint* shaders);
void emscripten_glGetBooleanv(GLenum pname, GLboolean* params);
void emscripten_glGetBufferParameteri64v(GLenum target, GLenum pname, GLint64* params);
void emscripten_glGetBufferParameteriv(GLenum target, GLenum pname, GLint* params);
void emscripten_glGetFloatv(GLenum pname, GLfloat* params);
void emscripten_glGetFramebufferAttachmentParameteriv(GLenum target, GLenum attachment, GLenum pname, GLint* params);
void emscripten_glGetInteger64i_v(GLenum pname, GLuint index, GLint64* data);
void emscripten_glGetInteger64v(GLenum pname, GLint64* params);
void emscripten_glGetIntegeri_v(GLenum pname, GLuint index, GLint* data);
void emscripten_glGetIntegerv(GLenum pname, GLint* params);
void emscripten_glGetInternalformativ(GLenum target, GLenum format, GLenum pname, GLsizei bufSize, GLint* params);
void emscripten_glGetProgramInfoLog(GLuint program, GLsizei bufsize, GLsizei* length, char* infolog);
void emscripten_glGetProgramiv(GLuint program, GLenum pname, GLint* params);
void emscripten_glGetQueryObjectuiv(GLuint id, GLenum pname, GLuint* params);
void emscripten_glGetQueryiv(GLenum target, GLenum pname, GLint* params);
void emscripten_glGetRenderbufferParameteriv(GLenum target, GLenum pname, GLint* params);
void emscripten_glGetSamplerParameterfv(GLuint sampler, GLenum pname, GLfloat* params);
void emscripten_glGetSamplerParameteriv(GLuint sampler, GLenum pname, GLint* params);
void emscripten_glGetShaderInfoLog(GLuint shader, GLsizei bufsize, GLsizei* length, char* infolog);
void emscripten_glGetShaderPrecisionFormat(GLenum shadertype, GLenum precisiontype, GLint* range, GLint* precision);
void emscripten_glGetShaderSource(GLuint shader, GLsizei bufsize, GLsizei* length, char* source);
void emscripten_glGetShaderiv(GLuint shader, GLenum pname, GLint* params);
void emscripten_glGetSynciv(GLsync sync, GLenum pname, GLsizei bufsize, GLsizei* length, GLint* values);
void emscripten_glGetTexParameterfv(GLenum target, GLenum pname, GLfloat* params);
void emscripten_glGetTexParameteriv(GLenum target, GLenum pname, GLint* params);
void emscripten_glGetTransformFeedbackVarying(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLsizei* size, GLenum* type, char* name);
void emscripten_glGetUniformIndices(GLuint program, GLsizei count, const char* const* names, GLuint* indices);
void emscripten_glGetUniformfv(GLuint program, GLint location, GLfloat* params);
void emscripten_glGetUniformiv(GLuint program, GLint location, GLint* params);
void emscripten_glGetUniformuiv(GLuint program, GLint location, GLuint* params);
void emscripten_glGetVertexAttribIiv(GLuint index, GLenum pname, GLint* params);
void emscripten_glGetVertexAttribIuiv(GLuint index, GLenum pname, GLuint* params);
void emscripten_glGetVertexAttribPointerv(GLuint index, GLenum pname, void** pointer);
void emscripten_glGetVertexAttribfv(GLuint index, GLenum pname, GLfloat* params);
void emscripten_glGetVertexAttribiv(GLuint index, GLenum pname, GLint* params);
void emscripten_glHint(GLenum target, GLenum mode);
void emscripten_glInvalidateFramebuffer(GLenum target, GLsizei count, const GLenum* attachments);
void emscripten_glInvalidateSubFramebuffer(GLenum target, GLsizei count, const GLenum* attachments, GLint x, GLint y, GLsizei width, GLsizei height);
void emscripten_glLineWidth(GLfloat width);
void emscripten_glLinkProgram(GLuint program);
void emscripten_glPauseTransformFeedback();
void emscripten_glPixelStorei(GLenum pname, GLint param);
void emscripten_glPolygonOffset(GLfloat factor, GLfloat units);
void emscripten_glReadBuffer(GLenum src);
void emscripten_glReadPixels(GLint x, GLint y, GLsizei width, GLsizei height, GLenum format, GLenum type, void* pixels);
void emscripten_glReleaseShaderCompiler();
void emscripten_glRenderbufferStorage(GLenum target, GLenum internalformat, GLsizei width, GLsizei height);
void emscripten_glRenderbufferStorageMultisample(GLenum target, GLsizei samples, GLenum internalformat, GLsizei width, GLsizei height);
void emscripten_glResumeTransformFeedback();
void emscripten_glSampleCoverage(GLclampf value, GLboolean invert);
void emscripten_glSamplerParameterf(GLuint sampler, GLenum pname, GLfloat param);
void emscripten_glSamplerParameterfv(GLuint sampler, GLenum pname, const GLfloat* params);
void emscripten_glSamplerParameteri(GLuint sampler, GLenum pname, GLint param);
void emscripten_glSamplerParameteriv(GLuint sampler, GLenum pname, const GLint* params);
void emscripten_glScissor(GLint x, GLint y, GLsizei width, GLsizei height);
void emscripten_glShaderBinary(GLsizei n, const GLuint* shaders, GLenum binaryformat, const void* binary, GLsizei length);
void emscripten_glShaderSource(GLuint shader, GLsizei count, const GLchar* const* str, const GLint* length);
void emscripten_glStencilFunc(GLenum func, GLint ref, GLuint mask);
void emscripten_glStencilFuncSeparate(GLenum face, GLenum func, GLint ref, GLuint mask);
void emscripten_glStencilMask(GLuint mask);
void emscripten_glStencilMaskSeparate(GLenum face, GLuint mask);
void emscripten_glStencilOp(GLenum fail, GLenum zfail, GLenum zpass);
void emscripten_glStencilOpSeparate(GLenum face, GLenum fail, GLenum zfail, GLenum zpass);
void emscripten_glTexImage2D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLint border, GLenum format, GLenum type, const void* pixels);
void emscripten_glTexImage3D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLsizei depth, GLint border, GLenum format, GLenum type, const void* pixels);
void emscripten_glTexParameterf(GLenum target, GLenum pname, GLfloat param);
void emscripten_glTexParameterfv(GLenum target, GLenum pname, const GLfloat* params);
void emscripten_glTexParameteri(GLenum target, GLenum pname, GLint param);
void emscripten_glTexParameteriv(GLenum target, GLenum pname, const GLint* params);
void emscripten_glTexStorage2D(GLenum target, GLsizei levels, GLenum internalFormat, GLsizei width, GLsizei height);
void emscripten_glTexStorage3D(GLenum target, GLsizei levels, GLenum internalFormat, GLsizei width, GLsizei height, GLsizei depth);
void emscripten_glTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLenum type, const void* pixels);
void emscripten_glTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLsizei width, GLsizei height, GLsizei depth, GLenum format, GLenum type, const void* pixels);
void emscripten_glTransformFeedbackVaryings(GLuint program, GLsizei count, const char* const* varyings, GLenum buffermode);
void emscripten_glUniform1f(GLint location, GLfloat x);
void emscripten_glUniform1fv(GLint location, GLsizei count, const GLfloat* v);
void emscripten_glUniform1i(GLint location, GLint x);
void emscripten_glUniform1iv(GLint location, GLsizei count, const GLint* v);
void emscripten_glUniform1ui(GLint location, GLuint x);
void emscripten_glUniform1uiv(GLint location, GLsizei count, const GLuint* v);
void emscripten_glUniform2f(GLint location, GLfloat x, GLfloat y);
void emscripten_glUniform2fv(GLint location, GLsizei count, const GLfloat* v);
void emscripten_glUniform2i(GLint location, GLint x, GLint y);
void emscripten_glUniform2iv(GLint location, GLsizei count, const GLint* v);
void emscripten_glUniform2ui(GLint location, GLuint x, GLuint y);
void emscripten_glUniform2uiv(GLint location, GLsizei count, const GLuint* v);
void emscripten_glUniform3f(GLint location, GLfloat x, GLfloat y, GLfloat z);
void emscripten_glUniform3fv(GLint location, GLsizei count, const GLfloat* v);
void emscripten_glUniform3i(GLint location, GLint x, GLint y, GLint z);
void emscripten_glUniform3iv(GLint location, GLsizei count, const GLint* v);
void emscripten_glUniform3ui(GLint location, GLuint x, GLuint y, GLuint z);
void emscripten_glUniform3uiv(GLint location, GLsizei count, const GLuint* v);
void emscripten_glUniform4f(GLint location, GLfloat x, GLfloat y, GLfloat z, GLfloat w);
void emscripten_glUniform4fv(GLint location, GLsizei count, const GLfloat* v);
void emscripten_glUniform4i(GLint location, GLint x, GLint y, GLint z, GLint w);
void emscripten_glUniform4iv(GLint location, GLsizei count, const GLint* v);
void emscripten_glUniform4ui(GLint location, GLuint x, GLuint y, GLuint z, GLuint w);
void emscripten_glUniform4uiv(GLint location, GLsizei count, const GLuint* v);
void emscripten_glUniformBlockBinding(GLuint program, GLuint index, GLuint binding);
void emscripten_glUniformMatrix2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix2x3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix2x4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix3x2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix3x4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix4x2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUniformMatrix4x3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value);
void emscripten_glUseProgram(GLuint program);
void emscripten_glValidateProgram(GLuint program);
void emscripten_glVertexAttrib1f(GLuint indx, GLfloat x);
void emscripten_glVertexAttrib1fv(GLuint indx, const GLfloat* values);
void emscripten_glVertexAttrib2f(GLuint indx, GLfloat x, GLfloat y);
void emscripten_glVertexAttrib2fv(GLuint indx, const GLfloat* values);
void emscripten_glVertexAttrib3f(GLuint indx, GLfloat x, GLfloat y, GLfloat z);
void emscripten_glVertexAttrib3fv(GLuint indx, const GLfloat* values);
void emscripten_glVertexAttrib4f(GLuint indx, GLfloat x, GLfloat y, GLfloat z, GLfloat w);
void emscripten_glVertexAttrib4fv(GLuint indx, const GLfloat* values);
void emscripten_glVertexAttribDivisor(GLuint index, GLuint divisor);
void emscripten_glVertexAttribI4i(GLuint indx, GLint x, GLint y, GLint z, GLint w);
void emscripten_glVertexAttribI4iv(GLuint indx, const GLint* values);
void emscripten_glVertexAttribI4ui(GLuint indx, GLuint x, GLuint y, GLuint z, GLuint w);
void emscripten_glVertexAttribI4uiv(GLuint indx, const GLuint* values);
void emscripten_glVertexAttribIPointer(GLuint indx, GLint size, GLenum type, GLsizei stride, const void* ptr);
void emscripten_glVertexAttribPointer(GLuint indx, GLint size, GLenum type, GLboolean normalized, GLsizei stride, const void* ptr);
void emscripten_glViewport(GLint x, GLint y, GLsizei width, GLsizei height);
void emscripten_glWaitSync(GLsync sync, GLbitfield flags, GLuint64 timeout);
}  // extern "C"

namespace manganese {

class WebGlCalls : public gpu::gles2::GLES2InterfaceStub {
 public:
  void ActiveTexture(GLenum texture) override {
    Use();
    emscripten_glActiveTexture(texture);
  }
  void AttachShader(GLuint program, GLuint shader) override {
    Use();
    emscripten_glAttachShader(program, shader);
  }
  void BindAttribLocation(GLuint program, GLuint index, const char* name) override {
    Use();
    emscripten_glBindAttribLocation(program, index, name);
  }
  void BindBuffer(GLenum target, GLuint buffer) override {
    Use();
    emscripten_glBindBuffer(target, buffer);
  }
  void BindBufferBase(GLenum target, GLuint index, GLuint buffer) override {
    Use();
    emscripten_glBindBufferBase(target, index, buffer);
  }
  void BindBufferRange(GLenum target, GLuint index, GLuint buffer, GLintptr offset, GLsizeiptr size) override {
    Use();
    emscripten_glBindBufferRange(target, index, buffer, offset, size);
  }
  void BindFramebuffer(GLenum target, GLuint framebuffer) override {
    Use();
    emscripten_glBindFramebuffer(target, framebuffer);
  }
  void BindRenderbuffer(GLenum target, GLuint renderbuffer) override {
    Use();
    emscripten_glBindRenderbuffer(target, renderbuffer);
  }
  void BindSampler(GLuint unit, GLuint sampler) override {
    Use();
    emscripten_glBindSampler(unit, sampler);
  }
  void BindTexture(GLenum target, GLuint texture) override {
    Use();
    emscripten_glBindTexture(target, texture);
  }
  void BindTransformFeedback(GLenum target, GLuint transformfeedback) override {
    Use();
    emscripten_glBindTransformFeedback(target, transformfeedback);
  }
  void BlendColor(GLclampf red, GLclampf green, GLclampf blue, GLclampf alpha) override {
    Use();
    emscripten_glBlendColor(red, green, blue, alpha);
  }
  void BlendEquation(GLenum mode) override {
    Use();
    emscripten_glBlendEquation(mode);
  }
  void BlendEquationSeparate(GLenum modeRGB, GLenum modeAlpha) override {
    Use();
    emscripten_glBlendEquationSeparate(modeRGB, modeAlpha);
  }
  void BlendFunc(GLenum sfactor, GLenum dfactor) override {
    Use();
    emscripten_glBlendFunc(sfactor, dfactor);
  }
  void BlendFuncSeparate(GLenum srcRGB, GLenum dstRGB, GLenum srcAlpha, GLenum dstAlpha) override {
    Use();
    emscripten_glBlendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha);
  }
  void BufferData(GLenum target, GLsizeiptr size, const void* data, GLenum usage) override {
    Use();
    emscripten_glBufferData(target, size, data, usage);
  }
  void BufferSubData(GLenum target, GLintptr offset, GLsizeiptr size, const void* data) override {
    Use();
    emscripten_glBufferSubData(target, offset, size, data);
  }
  GLenum CheckFramebufferStatus(GLenum target) override {
    Use();
    return emscripten_glCheckFramebufferStatus(target);
  }
  void Clear(GLbitfield mask) override {
    Use();
    emscripten_glClear(mask);
  }
  void ClearBufferfi(GLenum buffer, GLint drawbuffers, GLfloat depth, GLint stencil) override {
    Use();
    emscripten_glClearBufferfi(buffer, drawbuffers, depth, stencil);
  }
  void ClearBufferfv(GLenum buffer, GLint drawbuffers, const GLfloat* value) override {
    Use();
    emscripten_glClearBufferfv(buffer, drawbuffers, value);
  }
  void ClearBufferiv(GLenum buffer, GLint drawbuffers, const GLint* value) override {
    Use();
    emscripten_glClearBufferiv(buffer, drawbuffers, value);
  }
  void ClearBufferuiv(GLenum buffer, GLint drawbuffers, const GLuint* value) override {
    Use();
    emscripten_glClearBufferuiv(buffer, drawbuffers, value);
  }
  void ClearColor(GLclampf red, GLclampf green, GLclampf blue, GLclampf alpha) override {
    Use();
    emscripten_glClearColor(red, green, blue, alpha);
  }
  void ClearDepthf(GLclampf depth) override {
    Use();
    emscripten_glClearDepthf(depth);
  }
  void ClearStencil(GLint s) override {
    Use();
    emscripten_glClearStencil(s);
  }
  GLenum ClientWaitSync(GLsync sync, GLbitfield flags, GLuint64 timeout) override {
    Use();
    return emscripten_glClientWaitSync(sync, flags, timeout);
  }
  void ColorMask(GLboolean red, GLboolean green, GLboolean blue, GLboolean alpha) override {
    Use();
    emscripten_glColorMask(red, green, blue, alpha);
  }
  void CompileShader(GLuint shader) override {
    Use();
    emscripten_glCompileShader(shader);
  }
  void CompressedTexImage2D(GLenum target, GLint level, GLenum internalformat, GLsizei width, GLsizei height, GLint border, GLsizei imageSize, const void* data) override {
    Use();
    emscripten_glCompressedTexImage2D(target, level, internalformat, width, height, border, imageSize, data);
  }
  void CompressedTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLsizei imageSize, const void* data) override {
    Use();
    emscripten_glCompressedTexSubImage2D(target, level, xoffset, yoffset, width, height, format, imageSize, data);
  }
  void CompressedTexImage3D(GLenum target, GLint level, GLenum internalformat, GLsizei width, GLsizei height, GLsizei depth, GLint border, GLsizei imageSize, const void* data) override {
    Use();
    emscripten_glCompressedTexImage3D(target, level, internalformat, width, height, depth, border, imageSize, data);
  }
  void CompressedTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLsizei width, GLsizei height, GLsizei depth, GLenum format, GLsizei imageSize, const void* data) override {
    Use();
    emscripten_glCompressedTexSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, imageSize, data);
  }
  void CopyBufferSubData(GLenum readtarget, GLenum writetarget, GLintptr readoffset, GLintptr writeoffset, GLsizeiptr size) override {
    Use();
    emscripten_glCopyBufferSubData(readtarget, writetarget, readoffset, writeoffset, size);
  }
  void CopyTexImage2D(GLenum target, GLint level, GLenum internalformat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border) override {
    Use();
    emscripten_glCopyTexImage2D(target, level, internalformat, x, y, width, height, border);
  }
  void CopyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glCopyTexSubImage2D(target, level, xoffset, yoffset, x, y, width, height);
  }
  void CopyTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLint x, GLint y, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glCopyTexSubImage3D(target, level, xoffset, yoffset, zoffset, x, y, width, height);
  }
  GLuint CreateProgram() override {
    Use();
    return emscripten_glCreateProgram();
  }
  GLuint CreateShader(GLenum type) override {
    Use();
    return emscripten_glCreateShader(type);
  }
  void CullFace(GLenum mode) override {
    Use();
    emscripten_glCullFace(mode);
  }
  void DeleteBuffers(GLsizei n, const GLuint* buffers) override {
    Use();
    emscripten_glDeleteBuffers(n, buffers);
  }
  void DeleteFramebuffers(GLsizei n, const GLuint* framebuffers) override {
    Use();
    emscripten_glDeleteFramebuffers(n, framebuffers);
  }
  void DeleteProgram(GLuint program) override {
    Use();
    emscripten_glDeleteProgram(program);
  }
  void DeleteRenderbuffers(GLsizei n, const GLuint* renderbuffers) override {
    Use();
    emscripten_glDeleteRenderbuffers(n, renderbuffers);
  }
  void DeleteSamplers(GLsizei n, const GLuint* samplers) override {
    Use();
    emscripten_glDeleteSamplers(n, samplers);
  }
  void DeleteSync(GLsync sync) override {
    Use();
    emscripten_glDeleteSync(sync);
  }
  void DeleteShader(GLuint shader) override {
    Use();
    emscripten_glDeleteShader(shader);
  }
  void DeleteTextures(GLsizei n, const GLuint* textures) override {
    Use();
    emscripten_glDeleteTextures(n, textures);
  }
  void DeleteTransformFeedbacks(GLsizei n, const GLuint* ids) override {
    Use();
    emscripten_glDeleteTransformFeedbacks(n, ids);
  }
  void DepthFunc(GLenum func) override {
    Use();
    emscripten_glDepthFunc(func);
  }
  void DepthMask(GLboolean flag) override {
    Use();
    emscripten_glDepthMask(flag);
  }
  void DepthRangef(GLclampf zNear, GLclampf zFar) override {
    Use();
    emscripten_glDepthRangef(zNear, zFar);
  }
  void DetachShader(GLuint program, GLuint shader) override {
    Use();
    emscripten_glDetachShader(program, shader);
  }
  void Disable(GLenum cap) override {
    Use();
    emscripten_glDisable(cap);
  }
  void DisableVertexAttribArray(GLuint index) override {
    Use();
    emscripten_glDisableVertexAttribArray(index);
  }
  void DrawArrays(GLenum mode, GLint first, GLsizei count) override {
    Use();
    emscripten_glDrawArrays(mode, first, count);
  }
  void DrawElements(GLenum mode, GLsizei count, GLenum type, const void* indices) override {
    Use();
    emscripten_glDrawElements(mode, count, type, indices);
  }
  void DrawRangeElements(GLenum mode, GLuint start, GLuint end, GLsizei count, GLenum type, const void* indices) override {
    Use();
    emscripten_glDrawRangeElements(mode, start, end, count, type, indices);
  }
  void Enable(GLenum cap) override {
    Use();
    emscripten_glEnable(cap);
  }
  void EnableVertexAttribArray(GLuint index) override {
    Use();
    emscripten_glEnableVertexAttribArray(index);
  }
  GLsync FenceSync(GLenum condition, GLbitfield flags) override {
    Use();
    return emscripten_glFenceSync(condition, flags);
  }
  void Finish() override {
    Use();
    emscripten_glFinish();
  }
  void Flush() override {
    Use();
    emscripten_glFlush();
  }
  void FramebufferRenderbuffer(GLenum target, GLenum attachment, GLenum renderbuffertarget, GLuint renderbuffer) override {
    Use();
    emscripten_glFramebufferRenderbuffer(target, attachment, renderbuffertarget, renderbuffer);
  }
  void FramebufferTexture2D(GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level) override {
    Use();
    emscripten_glFramebufferTexture2D(target, attachment, textarget, texture, level);
  }
  void FramebufferTextureLayer(GLenum target, GLenum attachment, GLuint texture, GLint level, GLint layer) override {
    Use();
    emscripten_glFramebufferTextureLayer(target, attachment, texture, level, layer);
  }
  void FrontFace(GLenum mode) override {
    Use();
    emscripten_glFrontFace(mode);
  }
  void GenBuffers(GLsizei n, GLuint* buffers) override {
    Use();
    emscripten_glGenBuffers(n, buffers);
  }
  void GenerateMipmap(GLenum target) override {
    Use();
    emscripten_glGenerateMipmap(target);
  }
  void GenFramebuffers(GLsizei n, GLuint* framebuffers) override {
    Use();
    emscripten_glGenFramebuffers(n, framebuffers);
  }
  void GenRenderbuffers(GLsizei n, GLuint* renderbuffers) override {
    Use();
    emscripten_glGenRenderbuffers(n, renderbuffers);
  }
  void GenSamplers(GLsizei n, GLuint* samplers) override {
    Use();
    emscripten_glGenSamplers(n, samplers);
  }
  void GenTextures(GLsizei n, GLuint* textures) override {
    Use();
    emscripten_glGenTextures(n, textures);
  }
  void GenTransformFeedbacks(GLsizei n, GLuint* ids) override {
    Use();
    emscripten_glGenTransformFeedbacks(n, ids);
  }
  void GetActiveAttrib(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLint* size, GLenum* type, char* name) override {
    Use();
    emscripten_glGetActiveAttrib(program, index, bufsize, length, size, type, name);
  }
  void GetActiveUniform(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLint* size, GLenum* type, char* name) override {
    Use();
    emscripten_glGetActiveUniform(program, index, bufsize, length, size, type, name);
  }
  void GetActiveUniformBlockiv(GLuint program, GLuint index, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetActiveUniformBlockiv(program, index, pname, params);
  }
  void GetActiveUniformBlockName(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, char* name) override {
    Use();
    emscripten_glGetActiveUniformBlockName(program, index, bufsize, length, name);
  }
  void GetActiveUniformsiv(GLuint program, GLsizei count, const GLuint* indices, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetActiveUniformsiv(program, count, indices, pname, params);
  }
  void GetAttachedShaders(GLuint program, GLsizei maxcount, GLsizei* count, GLuint* shaders) override {
    Use();
    emscripten_glGetAttachedShaders(program, maxcount, count, shaders);
  }
  GLint GetAttribLocation(GLuint program, const char* name) override {
    Use();
    return emscripten_glGetAttribLocation(program, name);
  }
  void GetBooleanv(GLenum pname, GLboolean* params) override {
    Use();
    emscripten_glGetBooleanv(pname, params);
  }
  void GetBufferParameteri64v(GLenum target, GLenum pname, GLint64* params) override {
    Use();
    emscripten_glGetBufferParameteri64v(target, pname, params);
  }
  void GetBufferParameteriv(GLenum target, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetBufferParameteriv(target, pname, params);
  }
  void GetFloatv(GLenum pname, GLfloat* params) override {
    Use();
    emscripten_glGetFloatv(pname, params);
  }
  GLint GetFragDataLocation(GLuint program, const char* name) override {
    Use();
    return emscripten_glGetFragDataLocation(program, name);
  }
  void GetFramebufferAttachmentParameteriv(GLenum target, GLenum attachment, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetFramebufferAttachmentParameteriv(target, attachment, pname, params);
  }
  void GetInteger64v(GLenum pname, GLint64* params) override {
    Use();
    emscripten_glGetInteger64v(pname, params);
  }
  void GetIntegeri_v(GLenum pname, GLuint index, GLint* data) override {
    Use();
    emscripten_glGetIntegeri_v(pname, index, data);
  }
  void GetInteger64i_v(GLenum pname, GLuint index, GLint64* data) override {
    Use();
    emscripten_glGetInteger64i_v(pname, index, data);
  }
  void GetInternalformativ(GLenum target, GLenum format, GLenum pname, GLsizei bufSize, GLint* params) override {
    Use();
    emscripten_glGetInternalformativ(target, format, pname, bufSize, params);
  }
  void GetProgramInfoLog(GLuint program, GLsizei bufsize, GLsizei* length, char* infolog) override {
    Use();
    emscripten_glGetProgramInfoLog(program, bufsize, length, infolog);
  }
  void GetRenderbufferParameteriv(GLenum target, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetRenderbufferParameteriv(target, pname, params);
  }
  void GetSamplerParameterfv(GLuint sampler, GLenum pname, GLfloat* params) override {
    Use();
    emscripten_glGetSamplerParameterfv(sampler, pname, params);
  }
  void GetSamplerParameteriv(GLuint sampler, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetSamplerParameteriv(sampler, pname, params);
  }
  void GetShaderiv(GLuint shader, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetShaderiv(shader, pname, params);
  }
  void GetShaderInfoLog(GLuint shader, GLsizei bufsize, GLsizei* length, char* infolog) override {
    Use();
    emscripten_glGetShaderInfoLog(shader, bufsize, length, infolog);
  }
  void GetShaderPrecisionFormat(GLenum shadertype, GLenum precisiontype, GLint* range, GLint* precision) override {
    Use();
    emscripten_glGetShaderPrecisionFormat(shadertype, precisiontype, range, precision);
  }
  void GetShaderSource(GLuint shader, GLsizei bufsize, GLsizei* length, char* source) override {
    Use();
    emscripten_glGetShaderSource(shader, bufsize, length, source);
  }
  const GLubyte* GetStringi(GLenum name, GLuint index) override {
    Use();
    return emscripten_glGetStringi(name, index);
  }
  void GetSynciv(GLsync sync, GLenum pname, GLsizei bufsize, GLsizei* length, GLint* values) override {
    Use();
    emscripten_glGetSynciv(sync, pname, bufsize, length, values);
  }
  void GetTexParameterfv(GLenum target, GLenum pname, GLfloat* params) override {
    Use();
    emscripten_glGetTexParameterfv(target, pname, params);
  }
  void GetTexParameteriv(GLenum target, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetTexParameteriv(target, pname, params);
  }
  void GetTransformFeedbackVarying(GLuint program, GLuint index, GLsizei bufsize, GLsizei* length, GLsizei* size, GLenum* type, char* name) override {
    Use();
    emscripten_glGetTransformFeedbackVarying(program, index, bufsize, length, size, type, name);
  }
  GLuint GetUniformBlockIndex(GLuint program, const char* name) override {
    Use();
    return emscripten_glGetUniformBlockIndex(program, name);
  }
  void GetUniformfv(GLuint program, GLint location, GLfloat* params) override {
    Use();
    emscripten_glGetUniformfv(program, location, params);
  }
  void GetUniformiv(GLuint program, GLint location, GLint* params) override {
    Use();
    emscripten_glGetUniformiv(program, location, params);
  }
  void GetUniformuiv(GLuint program, GLint location, GLuint* params) override {
    Use();
    emscripten_glGetUniformuiv(program, location, params);
  }
  void GetUniformIndices(GLuint program, GLsizei count, const char* const* names, GLuint* indices) override {
    Use();
    emscripten_glGetUniformIndices(program, count, names, indices);
  }
  GLint GetUniformLocation(GLuint program, const char* name) override {
    Use();
    return emscripten_glGetUniformLocation(program, name);
  }
  void GetVertexAttribfv(GLuint index, GLenum pname, GLfloat* params) override {
    Use();
    emscripten_glGetVertexAttribfv(index, pname, params);
  }
  void GetVertexAttribiv(GLuint index, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetVertexAttribiv(index, pname, params);
  }
  void GetVertexAttribIiv(GLuint index, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetVertexAttribIiv(index, pname, params);
  }
  void GetVertexAttribIuiv(GLuint index, GLenum pname, GLuint* params) override {
    Use();
    emscripten_glGetVertexAttribIuiv(index, pname, params);
  }
  void GetVertexAttribPointerv(GLuint index, GLenum pname, void** pointer) override {
    Use();
    emscripten_glGetVertexAttribPointerv(index, pname, pointer);
  }
  void Hint(GLenum target, GLenum mode) override {
    Use();
    emscripten_glHint(target, mode);
  }
  void InvalidateFramebuffer(GLenum target, GLsizei count, const GLenum* attachments) override {
    Use();
    emscripten_glInvalidateFramebuffer(target, count, attachments);
  }
  void InvalidateSubFramebuffer(GLenum target, GLsizei count, const GLenum* attachments, GLint x, GLint y, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glInvalidateSubFramebuffer(target, count, attachments, x, y, width, height);
  }
  GLboolean IsBuffer(GLuint buffer) override {
    Use();
    return emscripten_glIsBuffer(buffer);
  }
  GLboolean IsEnabled(GLenum cap) override {
    Use();
    return emscripten_glIsEnabled(cap);
  }
  GLboolean IsFramebuffer(GLuint framebuffer) override {
    Use();
    return emscripten_glIsFramebuffer(framebuffer);
  }
  GLboolean IsProgram(GLuint program) override {
    Use();
    return emscripten_glIsProgram(program);
  }
  GLboolean IsRenderbuffer(GLuint renderbuffer) override {
    Use();
    return emscripten_glIsRenderbuffer(renderbuffer);
  }
  GLboolean IsSampler(GLuint sampler) override {
    Use();
    return emscripten_glIsSampler(sampler);
  }
  GLboolean IsShader(GLuint shader) override {
    Use();
    return emscripten_glIsShader(shader);
  }
  GLboolean IsSync(GLsync sync) override {
    Use();
    return emscripten_glIsSync(sync);
  }
  GLboolean IsTexture(GLuint texture) override {
    Use();
    return emscripten_glIsTexture(texture);
  }
  GLboolean IsTransformFeedback(GLuint transformfeedback) override {
    Use();
    return emscripten_glIsTransformFeedback(transformfeedback);
  }
  void LineWidth(GLfloat width) override {
    Use();
    emscripten_glLineWidth(width);
  }
  void LinkProgram(GLuint program) override {
    Use();
    emscripten_glLinkProgram(program);
  }
  void PauseTransformFeedback() override {
    Use();
    emscripten_glPauseTransformFeedback();
  }
  void PixelStorei(GLenum pname, GLint param) override {
    Use();
    emscripten_glPixelStorei(pname, param);
  }
  void PolygonOffset(GLfloat factor, GLfloat units) override {
    Use();
    emscripten_glPolygonOffset(factor, units);
  }
  void ReadBuffer(GLenum src) override {
    Use();
    emscripten_glReadBuffer(src);
  }
  void ReadPixels(GLint x, GLint y, GLsizei width, GLsizei height, GLenum format, GLenum type, void* pixels) override {
    Use();
    emscripten_glReadPixels(x, y, width, height, format, type, pixels);
  }
  void ReleaseShaderCompiler() override {
    Use();
    emscripten_glReleaseShaderCompiler();
  }
  void ResumeTransformFeedback() override {
    Use();
    emscripten_glResumeTransformFeedback();
  }
  void SampleCoverage(GLclampf value, GLboolean invert) override {
    Use();
    emscripten_glSampleCoverage(value, invert);
  }
  void SamplerParameterf(GLuint sampler, GLenum pname, GLfloat param) override {
    Use();
    emscripten_glSamplerParameterf(sampler, pname, param);
  }
  void SamplerParameterfv(GLuint sampler, GLenum pname, const GLfloat* params) override {
    Use();
    emscripten_glSamplerParameterfv(sampler, pname, params);
  }
  void SamplerParameteri(GLuint sampler, GLenum pname, GLint param) override {
    Use();
    emscripten_glSamplerParameteri(sampler, pname, param);
  }
  void SamplerParameteriv(GLuint sampler, GLenum pname, const GLint* params) override {
    Use();
    emscripten_glSamplerParameteriv(sampler, pname, params);
  }
  void Scissor(GLint x, GLint y, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glScissor(x, y, width, height);
  }
  void ShaderBinary(GLsizei n, const GLuint* shaders, GLenum binaryformat, const void* binary, GLsizei length) override {
    Use();
    emscripten_glShaderBinary(n, shaders, binaryformat, binary, length);
  }
  void ShaderSource(GLuint shader, GLsizei count, const GLchar* const* str, const GLint* length) override {
    Use();
    emscripten_glShaderSource(shader, count, str, length);
  }
  void StencilFunc(GLenum func, GLint ref, GLuint mask) override {
    Use();
    emscripten_glStencilFunc(func, ref, mask);
  }
  void StencilFuncSeparate(GLenum face, GLenum func, GLint ref, GLuint mask) override {
    Use();
    emscripten_glStencilFuncSeparate(face, func, ref, mask);
  }
  void StencilMask(GLuint mask) override {
    Use();
    emscripten_glStencilMask(mask);
  }
  void StencilMaskSeparate(GLenum face, GLuint mask) override {
    Use();
    emscripten_glStencilMaskSeparate(face, mask);
  }
  void StencilOp(GLenum fail, GLenum zfail, GLenum zpass) override {
    Use();
    emscripten_glStencilOp(fail, zfail, zpass);
  }
  void StencilOpSeparate(GLenum face, GLenum fail, GLenum zfail, GLenum zpass) override {
    Use();
    emscripten_glStencilOpSeparate(face, fail, zfail, zpass);
  }
  void TexImage2D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLint border, GLenum format, GLenum type, const void* pixels) override {
    Use();
    emscripten_glTexImage2D(target, level, internalformat, width, height, border, format, type, pixels);
  }
  void TexImage3D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLsizei depth, GLint border, GLenum format, GLenum type, const void* pixels) override {
    Use();
    emscripten_glTexImage3D(target, level, internalformat, width, height, depth, border, format, type, pixels);
  }
  void TexParameterf(GLenum target, GLenum pname, GLfloat param) override {
    Use();
    emscripten_glTexParameterf(target, pname, param);
  }
  void TexParameterfv(GLenum target, GLenum pname, const GLfloat* params) override {
    Use();
    emscripten_glTexParameterfv(target, pname, params);
  }
  void TexParameteri(GLenum target, GLenum pname, GLint param) override {
    Use();
    emscripten_glTexParameteri(target, pname, param);
  }
  void TexParameteriv(GLenum target, GLenum pname, const GLint* params) override {
    Use();
    emscripten_glTexParameteriv(target, pname, params);
  }
  void TexStorage3D(GLenum target, GLsizei levels, GLenum internalFormat, GLsizei width, GLsizei height, GLsizei depth) override {
    Use();
    emscripten_glTexStorage3D(target, levels, internalFormat, width, height, depth);
  }
  void TexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLenum type, const void* pixels) override {
    Use();
    emscripten_glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixels);
  }
  void TexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLsizei width, GLsizei height, GLsizei depth, GLenum format, GLenum type, const void* pixels) override {
    Use();
    emscripten_glTexSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, pixels);
  }
  void TransformFeedbackVaryings(GLuint program, GLsizei count, const char* const* varyings, GLenum buffermode) override {
    Use();
    emscripten_glTransformFeedbackVaryings(program, count, varyings, buffermode);
  }
  void Uniform1f(GLint location, GLfloat x) override {
    Use();
    emscripten_glUniform1f(location, x);
  }
  void Uniform1fv(GLint location, GLsizei count, const GLfloat* v) override {
    Use();
    emscripten_glUniform1fv(location, count, v);
  }
  void Uniform1i(GLint location, GLint x) override {
    Use();
    emscripten_glUniform1i(location, x);
  }
  void Uniform1iv(GLint location, GLsizei count, const GLint* v) override {
    Use();
    emscripten_glUniform1iv(location, count, v);
  }
  void Uniform1ui(GLint location, GLuint x) override {
    Use();
    emscripten_glUniform1ui(location, x);
  }
  void Uniform1uiv(GLint location, GLsizei count, const GLuint* v) override {
    Use();
    emscripten_glUniform1uiv(location, count, v);
  }
  void Uniform2f(GLint location, GLfloat x, GLfloat y) override {
    Use();
    emscripten_glUniform2f(location, x, y);
  }
  void Uniform2fv(GLint location, GLsizei count, const GLfloat* v) override {
    Use();
    emscripten_glUniform2fv(location, count, v);
  }
  void Uniform2i(GLint location, GLint x, GLint y) override {
    Use();
    emscripten_glUniform2i(location, x, y);
  }
  void Uniform2iv(GLint location, GLsizei count, const GLint* v) override {
    Use();
    emscripten_glUniform2iv(location, count, v);
  }
  void Uniform2ui(GLint location, GLuint x, GLuint y) override {
    Use();
    emscripten_glUniform2ui(location, x, y);
  }
  void Uniform2uiv(GLint location, GLsizei count, const GLuint* v) override {
    Use();
    emscripten_glUniform2uiv(location, count, v);
  }
  void Uniform3f(GLint location, GLfloat x, GLfloat y, GLfloat z) override {
    Use();
    emscripten_glUniform3f(location, x, y, z);
  }
  void Uniform3fv(GLint location, GLsizei count, const GLfloat* v) override {
    Use();
    emscripten_glUniform3fv(location, count, v);
  }
  void Uniform3i(GLint location, GLint x, GLint y, GLint z) override {
    Use();
    emscripten_glUniform3i(location, x, y, z);
  }
  void Uniform3iv(GLint location, GLsizei count, const GLint* v) override {
    Use();
    emscripten_glUniform3iv(location, count, v);
  }
  void Uniform3ui(GLint location, GLuint x, GLuint y, GLuint z) override {
    Use();
    emscripten_glUniform3ui(location, x, y, z);
  }
  void Uniform3uiv(GLint location, GLsizei count, const GLuint* v) override {
    Use();
    emscripten_glUniform3uiv(location, count, v);
  }
  void Uniform4f(GLint location, GLfloat x, GLfloat y, GLfloat z, GLfloat w) override {
    Use();
    emscripten_glUniform4f(location, x, y, z, w);
  }
  void Uniform4fv(GLint location, GLsizei count, const GLfloat* v) override {
    Use();
    emscripten_glUniform4fv(location, count, v);
  }
  void Uniform4i(GLint location, GLint x, GLint y, GLint z, GLint w) override {
    Use();
    emscripten_glUniform4i(location, x, y, z, w);
  }
  void Uniform4iv(GLint location, GLsizei count, const GLint* v) override {
    Use();
    emscripten_glUniform4iv(location, count, v);
  }
  void Uniform4ui(GLint location, GLuint x, GLuint y, GLuint z, GLuint w) override {
    Use();
    emscripten_glUniform4ui(location, x, y, z, w);
  }
  void Uniform4uiv(GLint location, GLsizei count, const GLuint* v) override {
    Use();
    emscripten_glUniform4uiv(location, count, v);
  }
  void UniformBlockBinding(GLuint program, GLuint index, GLuint binding) override {
    Use();
    emscripten_glUniformBlockBinding(program, index, binding);
  }
  void UniformMatrix2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix2fv(location, count, transpose, value);
  }
  void UniformMatrix2x3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix2x3fv(location, count, transpose, value);
  }
  void UniformMatrix2x4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix2x4fv(location, count, transpose, value);
  }
  void UniformMatrix3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix3fv(location, count, transpose, value);
  }
  void UniformMatrix3x2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix3x2fv(location, count, transpose, value);
  }
  void UniformMatrix3x4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix3x4fv(location, count, transpose, value);
  }
  void UniformMatrix4fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix4fv(location, count, transpose, value);
  }
  void UniformMatrix4x2fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix4x2fv(location, count, transpose, value);
  }
  void UniformMatrix4x3fv(GLint location, GLsizei count, GLboolean transpose, const GLfloat* value) override {
    Use();
    emscripten_glUniformMatrix4x3fv(location, count, transpose, value);
  }
  void UseProgram(GLuint program) override {
    Use();
    emscripten_glUseProgram(program);
  }
  void ValidateProgram(GLuint program) override {
    Use();
    emscripten_glValidateProgram(program);
  }
  void VertexAttrib1f(GLuint indx, GLfloat x) override {
    Use();
    emscripten_glVertexAttrib1f(indx, x);
  }
  void VertexAttrib1fv(GLuint indx, const GLfloat* values) override {
    Use();
    emscripten_glVertexAttrib1fv(indx, values);
  }
  void VertexAttrib2f(GLuint indx, GLfloat x, GLfloat y) override {
    Use();
    emscripten_glVertexAttrib2f(indx, x, y);
  }
  void VertexAttrib2fv(GLuint indx, const GLfloat* values) override {
    Use();
    emscripten_glVertexAttrib2fv(indx, values);
  }
  void VertexAttrib3f(GLuint indx, GLfloat x, GLfloat y, GLfloat z) override {
    Use();
    emscripten_glVertexAttrib3f(indx, x, y, z);
  }
  void VertexAttrib3fv(GLuint indx, const GLfloat* values) override {
    Use();
    emscripten_glVertexAttrib3fv(indx, values);
  }
  void VertexAttrib4f(GLuint indx, GLfloat x, GLfloat y, GLfloat z, GLfloat w) override {
    Use();
    emscripten_glVertexAttrib4f(indx, x, y, z, w);
  }
  void VertexAttrib4fv(GLuint indx, const GLfloat* values) override {
    Use();
    emscripten_glVertexAttrib4fv(indx, values);
  }
  void VertexAttribI4i(GLuint indx, GLint x, GLint y, GLint z, GLint w) override {
    Use();
    emscripten_glVertexAttribI4i(indx, x, y, z, w);
  }
  void VertexAttribI4iv(GLuint indx, const GLint* values) override {
    Use();
    emscripten_glVertexAttribI4iv(indx, values);
  }
  void VertexAttribI4ui(GLuint indx, GLuint x, GLuint y, GLuint z, GLuint w) override {
    Use();
    emscripten_glVertexAttribI4ui(indx, x, y, z, w);
  }
  void VertexAttribI4uiv(GLuint indx, const GLuint* values) override {
    Use();
    emscripten_glVertexAttribI4uiv(indx, values);
  }
  void VertexAttribIPointer(GLuint indx, GLint size, GLenum type, GLsizei stride, const void* ptr) override {
    Use();
    emscripten_glVertexAttribIPointer(indx, size, type, stride, ptr);
  }
  void VertexAttribPointer(GLuint indx, GLint size, GLenum type, GLboolean normalized, GLsizei stride, const void* ptr) override {
    Use();
    emscripten_glVertexAttribPointer(indx, size, type, normalized, stride, ptr);
  }
  void Viewport(GLint x, GLint y, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glViewport(x, y, width, height);
  }
  void WaitSync(GLsync sync, GLbitfield flags, GLuint64 timeout) override {
    Use();
    emscripten_glWaitSync(sync, flags, timeout);
  }
  void BlitFramebufferCHROMIUM(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter) override {
    Use();
    emscripten_glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);
  }
  void RenderbufferStorageMultisampleCHROMIUM(GLenum target, GLsizei samples, GLenum internalformat, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glRenderbufferStorageMultisample(target, samples, internalformat, width, height);
  }
  void TexStorage2DEXT(GLenum target, GLsizei levels, GLenum internalFormat, GLsizei width, GLsizei height) override {
    Use();
    emscripten_glTexStorage2D(target, levels, internalFormat, width, height);
  }
  void GenQueriesEXT(GLsizei n, GLuint* queries) override {
    Use();
    emscripten_glGenQueries(n, queries);
  }
  void DeleteQueriesEXT(GLsizei n, const GLuint* queries) override {
    Use();
    emscripten_glDeleteQueries(n, queries);
  }
  GLboolean IsQueryEXT(GLuint id) override {
    Use();
    return emscripten_glIsQuery(id);
  }
  void BeginQueryEXT(GLenum target, GLuint id) override {
    Use();
    emscripten_glBeginQuery(target, id);
  }
  void BeginTransformFeedback(GLenum primitivemode) override {
    Use();
    emscripten_glBeginTransformFeedback(primitivemode);
  }
  void EndQueryEXT(GLenum target) override {
    Use();
    emscripten_glEndQuery(target);
  }
  void EndTransformFeedback() override {
    Use();
    emscripten_glEndTransformFeedback();
  }
  void GetQueryivEXT(GLenum target, GLenum pname, GLint* params) override {
    Use();
    emscripten_glGetQueryiv(target, pname, params);
  }
  void GetQueryObjectuivEXT(GLuint id, GLenum pname, GLuint* params) override {
    Use();
    emscripten_glGetQueryObjectuiv(id, pname, params);
  }
  void GenVertexArraysOES(GLsizei n, GLuint* arrays) override {
    Use();
    emscripten_glGenVertexArrays(n, arrays);
  }
  void DeleteVertexArraysOES(GLsizei n, const GLuint* arrays) override {
    Use();
    emscripten_glDeleteVertexArrays(n, arrays);
  }
  GLboolean IsVertexArrayOES(GLuint array) override {
    Use();
    return emscripten_glIsVertexArray(array);
  }
  void BindVertexArrayOES(GLuint array) override {
    Use();
    emscripten_glBindVertexArray(array);
  }
  void DrawArraysInstancedANGLE(GLenum mode, GLint first, GLsizei count, GLsizei primcount) override {
    Use();
    emscripten_glDrawArraysInstanced(mode, first, count, primcount);
  }
  void DrawElementsInstancedANGLE(GLenum mode, GLsizei count, GLenum type, const void* indices, GLsizei primcount) override {
    Use();
    emscripten_glDrawElementsInstanced(mode, count, type, indices, primcount);
  }
  void VertexAttribDivisorANGLE(GLuint index, GLuint divisor) override {
    Use();
    emscripten_glVertexAttribDivisor(index, divisor);
  }
  void DrawBuffersEXT(GLsizei count, const GLenum* bufs) override {
    Use();
    emscripten_glDrawBuffers(count, bufs);
  }

 protected:
  // Makes this context the one that the calls are for.
  virtual void Use() = 0;
};

}  // namespace manganese
