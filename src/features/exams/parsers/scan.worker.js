import {enhancePixels} from './pageLayout.js';

self.onmessage=({data:image})=>{
    enhancePixels(image.data,image.width,image.height);
    self.postMessage(image,[image.data.buffer]);
};
