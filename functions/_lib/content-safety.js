import { parse, parseFragment, serialize } from 'parse5';

const DANGEROUS_TAGS = new Set([
  'animate',
  'animatemotion',
  'animatetransform',
  'applet',
  'base',
  'embed',
  'foreignobject',
  'frame',
  'frameset',
  'iframe',
  'object',
  'portal',
  'set',
]);
const URL_ATTRIBUTES = new Set([
  'action',
  'background',
  'cite',
  'data',
  'formaction',
  'href',
  'manifest',
  'poster',
  'src',
  'xlink:href',
]);

function isTrustedScript(src) {
  if (typeof src !== 'string' || !src.trim()) return false;
  try {
    const value = src.trim();
    if (!value.startsWith('/js/') || value.startsWith('//')) return false;
    const url = new URL(value, 'https://facesworld.invalid');
    return (
      url.origin === 'https://facesworld.invalid' &&
      url.pathname.startsWith('/js/')
    );
  } catch (e) {
    return false;
  }
}

function isSafeUrl(value) {
  const normalized = String(value || '')
    .replace(/[\u0000-\u0020]+/g, '')
    .toLowerCase();
  return !/^(?:javascript|vbscript|data):/.test(normalized);
}

function getAttribute(node, name) {
  const attr = (node.attrs || []).find(function (item) {
    return item.name.toLowerCase() === name;
  });
  return attr ? attr.value : '';
}

function isDangerousNode(node) {
  if (!node.tagName) return false;
  const tagName = node.tagName.toLowerCase();
  if (DANGEROUS_TAGS.has(tagName)) return true;
  if (tagName === 'script') return !isTrustedScript(getAttribute(node, 'src'));
  if (tagName === 'meta') return /^refresh$/i.test(getAttribute(node, 'http-equiv'));
  return false;
}

function sanitizeTree(parent) {
  if (!Array.isArray(parent.childNodes)) return;

  parent.childNodes = parent.childNodes.filter(function (node) {
    return !isDangerousNode(node);
  });

  for (const node of parent.childNodes) {
    if (!node.tagName) {
      sanitizeTree(node);
      continue;
    }

    node.attrs = (node.attrs || []).filter(function (attr) {
      const name = attr.name.toLowerCase();
      return (
        !name.startsWith('on') &&
        name !== 'srcdoc' &&
        (!URL_ATTRIBUTES.has(name) || isSafeUrl(attr.value))
      );
    });
    sanitizeTree(node);
    if (node.content) sanitizeTree(node.content);
  }
}

export function sanitizeAuthorHtml(value) {
  const source = String(value == null ? '' : value);
  const isDocument = /<!doctype\s+html\b|<html\b/i.test(source);
  const tree = isDocument ? parse(source) : parseFragment(source);
  sanitizeTree(tree);
  return serialize(tree);
}

export function hasStyleElementEscape(value) {
  let css = String(value == null ? '' : value).trim();
  css = css.replace(/^\s*<style\b[^>]*>/i, '').replace(/<\/style>\s*$/i, '');
  return /<\/\s*style\b/i.test(css);
}

export function isAllowedAuthorScriptSource(src) {
  return isTrustedScript(src);
}
